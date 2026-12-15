// Another computer taking over a host (#612): two real Runtimes and HostManagers, each with its own store and data
// folder (so each sends its own remote-instance), over fakeSsh wired to the real in-process daemon and a socket shim.
// A takeover refuses the old turn’s unsettled `ask` with the takeover reason (never “stopped”), keeps its queued
// calls and prompts for its own Postbox instead of letting the taking-over Postbox refuse and drop them, and tells the
// person on the displaced Postbox that another Postbox is using the host.

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { createHostManager } from '../server/remote/hosts.mjs';
import { tokenFile } from '../server/remote/install.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { hostPaths, TURN_FILES } from '../shared/remote-protocol.mjs';
import * as arrange from './arrange.mjs';
import { FIXTURE_PROMPT, fixtureLines } from './fake-daemon.mjs';
import { fakeSsh } from './fake-ssh.mjs';
import { inProcessDaemon, socketShim } from './remote-broker-daemon-setup.mjs';
import { BLOCK, TOKEN, until, VERSION } from './remote-broker-fixtures.mjs';
import { forbidden, rig, running as rigRunning, settled as rigSettled } from './remote-turns-helpers.mjs';
import { hostHome } from './socket-base.mjs';
import { tempDir } from './temp-dirs.mjs';

const HOST = 'host.example.com';
const PROJECT_DIR = tempDir('pb-takeover-proj-');
const WORK_ROOT = tempDir('pb-takeover-work-');

/** One real host daemon in-process, with fakeSsh wiring and a helper to hold Postbox’s tool replies before takeover. */
async function makeHostDaemon() {
  const home = hostHome('pbto-');
  const p = hostPaths(home, VERSION);
  mkdirSync(p.root, { recursive: true, mode: 0o700 });
  writeFileSync(p.token, TOKEN, { mode: 0o600 });
  const work = join(home, 'work');
  mkdirSync(work);
  const alive = new Set();
  const { daemon } = inProcessDaemon(home, { alive });
  await daemon.start();
  let holdReplies = false;
  const endpoint = {
    connect() {
      const toDaemon = new PassThrough();
      const input = new PassThrough();
      const output = new PassThrough();
      let buf = '';
      input.on('data', (chunk) => {
        buf += chunk;
        for (let nl = buf.indexOf('\n'); nl !== -1; nl = buf.indexOf('\n')) {
          const line = buf.slice(0, nl + 1);
          buf = buf.slice(nl + 1);
          if (holdReplies && JSON.parse(line).type === 'reply') continue;
          toDaemon.write(line);
        }
      });
      input.on('end', () => toDaemon.end());
      daemon.connect({ input: toDaemon, output });
      return { stdin: input, stdout: output };
    },
  };
  const shimFor = async (/** @type {string} */ turn) => {
    const s = socketShim(daemon);
    s.shimSend('hello', { token: readFileSync(p.turn(turn, TURN_FILES.shimToken), 'utf8'), turn, shim: 'k'.repeat(32) });
    await until(() => s.got.find((m) => m.type === 'welcome'), 'the shim’s welcome');
    return s;
  };
  const finishTurn = (/** @type {string} */ turn) => {
    writeFileSync(p.turn(turn, TURN_FILES.out), `${fixtureLines().join('\n')}\n`, { mode: 0o600 });
    writeFileSync(p.turn(turn, TURN_FILES.exit), JSON.stringify({ code: 0, signal: null, at: 1 }), { mode: 0o600 });
    alive.delete(turn);
  };
  return {
    daemon,
    p,
    work,
    endpoint,
    shimFor,
    finishTurn,
    setHoldReplies: (/** @type {boolean} */ on) => {
      holdReplies = on;
    },
    async done() {
      await daemon.close();
      rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 25 });
    },
  };
}

/** One workstation’s Postbox (its own Store, dataDir, HostManager and Runtime) pointing at the shared host daemon. */
function makeWorkstation(hostDaemon) {
  const store = new Store(null);
  const dataDir = tempDir('pb-ws-');
  const ssh = fakeSsh({ daemon: /** @type {any} */ (hostDaemon.endpoint) });
  const f = forbidden();
  const claude = new ClaudeCodeAdapter({
    bin: 'claude',
    workRoot: WORK_ROOT,
    spawnImpl: f.spawnImpl,
    kill: f.kill,
    listProcesses: f.listProcesses,
  });
  /** @type {Runtime} */
  let rt;
  const hosts = createHostManager({
    getHost: (id) => rt.store.state.hosts?.[id] ?? null,
    dataDir,
    version: VERSION,
    spawn: ssh.spawn,
    delay: () => 5,
  });
  rt = new Runtime({
    store,
    adapters: new AdapterRegistry().register(claude),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, build: { version: VERSION } },
    hosts,
  });
  arrange.watchHosts(rt);
  store.emit('project', { id: 'p1', name: 'P', folder: PROJECT_DIR, hostFolders: {} });
  const host = rt.addHost({ name: HOST });
  store.emit('project', { ...store.state.projects.p1, hostFolders: { [host.id]: hostDaemon.work } });
  mkdirSync(join(dataDir, 'remote-tokens'), { recursive: true, mode: 0o700 });
  writeFileSync(tokenFile(dataDir, host.id), `${TOKEN}\n`, { mode: 0o600 });
  const persona = rt.createPersona({ handle: 'coder', backend: 'claude-code', remote: { hostId: host.id } });
  const t = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [persona.id] });
  return {
    rt,
    store,
    hosts,
    host,
    t,
    se: () => arrange.agentIn(rt, t.id),
    async done() {
      await rt.stopTurns({ graceMs: 50 });
      hosts.close();
    },
  };
}

/** Workstation B takes over the host and starts a turn of its own there, so B’s RemoteTurns listens to the host link. */
async function takeOverAndWork(b, hd, during = async () => {}) {
  b.hosts.link(b.host.id);
  b.rt.remote.onConnected(b.host.id, null);
  // Hold the host link open via B’s own turn right as B takes over.
  const connect = b.hosts.connect(b.host.id, { takeover: true });
  b.rt.sendMessage(b.t.id, { text: 'work on B' });
  await connect;
  await until(() => b.se().remoteTurn?.started === true, 'B’s turn to start on the host');
  await during();
  hd.finishTurn(b.se().remoteTurn.turn);
  await until(() => b.se().remoteTurn?.state === 'done', 'B’s turn to finish');
}

/** A queued and an asked call reach the host while Postbox’s replies are held back, so both are unsettled at a takeover. */
async function parkQueueAndAsk(hd, shim) {
  hd.setHoldReplies(true);
  shim.shimSend('call', { id: 'q1', name: 'show_block', args: { block: BLOCK } });
  const ack = await until(() => shim.got.find((m) => m.type === 'result' && m.id === 'q1'), 'the queued ack');
  assert.equal(ack.ok, true);
  shim.shimSend('call', { id: 'a1', name: 'search_assets', args: { query: 'plan' } });
  await until(() => hd.daemon.broker.pending.tools.length === 2, 'both calls parked in the broker');
  hd.setHoldReplies(false);
}

test('#612 a takeover refuses an unsettled ask with the takeover reason, keeps a queued show_block for its own Postbox, and shows it once taken back', async () => {
  const hd = await makeHostDaemon();
  const a = makeWorkstation(hd);
  const b = makeWorkstation(hd);
  try {
    a.rt.sendMessage(a.t.id, { text: 'show me a choice' });
    await until(() => a.se().remoteTurn?.started === true, 'the turn to start on the host');
    const turn = a.se().remoteTurn.turn;
    const shim = await hd.shimFor(turn);

    await parkQueueAndAsk(hd, shim);

    // Workstation B takes over the host and runs its own work there.
    await takeOverAndWork(b, hd);

    // The person on Workstation A sees the turn lost because another Postbox is using the host.
    await until(() => a.se().remoteTurn?.state === 'lost', 'A’s turn to be marked lost');
    const lostCard = a.store.items(a.t.id).find((i) => i.kind === 'agent' && i.status === 'failed');
    assert.match(lostCard?.error ?? '', /Another Postbox is using/);

    // The agent hears that another Postbox took over the host, never that its turn was stopped.
    const a1Res = await until(() => shim.got.find((m) => m.type === 'result' && m.id === 'a1'), 'the ask refusal');
    assert.equal(a1Res.ok, false);
    assert.match(a1Res.text, /Another Postbox took over this host/);
    assert.doesNotMatch(a1Res.text, /stopped or has ended/);

    // Workstation B neither showed the block nor wiped it from the host’s queue.
    assert.equal(
      b.store.items(b.t.id).some((i) => i.kind === 'block'),
      false,
    );
    assert.deepEqual(
      hd.daemon.broker.pending.tools.map((x) => x.id),
      ['q1'],
      'the queued show_block stays unsettled for Workstation A',
    );

    // Workstation A takes the host back, reattaches the turn, and shows the queued block.
    hd.finishTurn(turn);
    await a.hosts.connect(a.host.id, { takeover: true });
    await until(() => a.se().remoteTurn?.state === 'done', 'A to reattach and finish the turn');
    assert.equal(a.store.items(a.t.id).filter((i) => i.kind === 'block' && i.block?.id === BLOCK.id).length, 1);
    await until(() => hd.daemon.broker.pending.tools.length === 0, 'the reply written down');
  } finally {
    await a.done();
    await b.done();
    await hd.done();
  }
});

test('#612 a queued call kept across a takeover whose turn was canceled on its own Postbox leaves its agent a notice when its Postbox reconnects', async () => {
  const hd = await makeHostDaemon();
  const a = makeWorkstation(hd);
  const b = makeWorkstation(hd);
  try {
    a.rt.sendMessage(a.t.id, { text: 'define it' });
    await until(() => a.se().remoteTurn?.started === true, 'the turn to start on the host');
    const turn = a.se().remoteTurn.turn;
    const shim = await hd.shimFor(turn);

    // Queued while B drives the host, so no Postbox has applied it, and B mustn’t answer it.
    await takeOverAndWork(b, hd, async () => {
      shim.shimSend('call', { id: 'q1', name: 'define_term', args: { term: 'epoch', definition: 'a cut' } });
      assert.equal((await until(() => shim.got.find((m) => m.type === 'result' && m.id === 'q1'), 'the queued ack')).ok, true);
    });
    await until(() => a.se().remoteTurn?.state === 'lost', 'A’s turn lost');
    assert.deepEqual(
      hd.daemon.broker.pending.tools.map((x) => x.id),
      ['q1'],
    );
    // The person gives up on the lost turn on Workstation A, then takes the host back and runs the next turn.
    a.rt.remote.cancel(a.se().id);
    hd.finishTurn(turn);
    const back = a.hosts.connect(a.host.id, { takeover: true });
    a.rt.sendMessage(a.t.id, { text: 'carry on' });
    await back;
    await until(() => a.se().remoteTurn?.started === true && a.se().remoteTurn.turn !== turn, 'A’s next turn started');

    const notices = (a.store.state.inbox[a.se().id] ?? []).filter((e) => e.source === 'notice');
    assert.equal(notices.length, 1, 'A’s agent gets the refusal notice for q1');
    assert.match(notices[0].text, /define_term call from the host didn’t go through/);
    assert.equal(a.store.state.glossary[a.t.id]?.epoch, undefined);
    hd.finishTurn(a.se().remoteTurn.turn);
    await until(() => a.se().remoteTurn?.state === 'done', 'A’s next turn finished');
  } finally {
    await a.done();
    await b.done();
    await hd.done();
  }
});

test('#612 an older daemon sending an unowned turn’s calls and prompt to a taking-over Postbox gets the takeover refusal only for ask', async () => {
  const r = rig();
  const next = await rigRunning(r);
  r.link.hear({ type: 'tool', turn: 'other-ws-turn', id: 'q1', name: 'show_block', args: { block: BLOCK } });
  r.link.hear({ type: 'tool', turn: 'other-ws-turn', id: 'a1', name: 'search_assets', args: { query: 'x' } });
  r.link.hear({ type: 'prompt', turn: 'other-ws-turn', id: 'p1', entry: 'e1', request: FIXTURE_PROMPT });
  const asked = await until(() => r.link.sent.find((m) => m.type === 'reply' && m.id === 'a1'), 'the ask refusal');
  assert.equal(asked.ok, false);
  assert.match(asked.text, /Another Postbox took over this host/);
  assert.equal(
    r.link.sent.some((m) => m.type === 'reply' && m.id === 'q1'),
    false,
    'an unowned queued call is left unanswered on the host',
  );
  assert.equal(
    r.link.sent.some((m) => m.type === 'answer' && m.prompt === 'p1'),
    false,
    'an unowned prompt isn’t denied as ended by another workstation',
  );
  r.d.end(next);
  await rigSettled(r);
});
