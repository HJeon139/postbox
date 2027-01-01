// A Stop on a remote Codex turn whose host never confirms it (#2081), through the runtime: the real Runtime and
// CodexAdapter over tests/fake-daemon.mjs, whose stopped turns run on (stopExit: null), with Codex’s app-server
// answered as tests/codex-remote-fixture.mjs does. The adapter alone is in tests/codex-remote.test.mjs.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { clock } from '../server/remote/turns-shared.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import * as arrange from './arrange.mjs';
import { codexOnHost, RECORDED } from './codex-remote-fixture.mjs';
import { createFakeDaemon } from './fake-daemon.mjs';
import { fakeHosts, forbidden, HOST, sleep, starts, until, VERSION } from './remote-turns-helpers.mjs';

/**
 * A runtime with one Codex agent on a host whose turns never complete, and whose stops the host never confirms, unless
 * turnLines and stopExit say otherwise.
 * @param {import('node:test').TestContext} t  stops Codex on the host after the test, whatever its outcome
 * @param {{ remoteStopMs?: number, turnLines?: string[], stopExit?: { code: number | null, signal: string | null } | null }} [o]
 *   the adapter’s stop deadline (REMOTE_STOP_MS by default), what Codex says of a turn, and how a stopped one exits
 */
function codexAgent(t, { remoteStopMs, turnLines = [], stopExit = null } = {}) {
  const d = createFakeDaemon({ autoEnd: false, lines: [], stopExit });
  const hosts = fakeHosts(d);
  const f = forbidden();
  const own = { workRoot: '/tmp/pb-remote-never', spawnImpl: f.spawnImpl, kill: f.kill, listProcesses: f.listProcesses };
  const store = new Store(null);
  const rt = new Runtime({
    store,
    adapters: new AdapterRegistry()
      .register(new ClaudeCodeAdapter({ bin: 'claude', ...own }))
      .register(new CodexAdapter({ bin: 'codex', ...own, remoteStopMs }), { here: false }),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0, build: { version: VERSION } },
    hosts,
  });
  const notes = [];
  store.subscribe((ev) => ev.type === 'notify' && notes.push(ev.data));
  store.emit('project', { id: 'p1', name: 'P', folder: '/tmp' });
  const host = rt.addHost({ name: HOST });
  const p = rt.createPersona({ handle: 'far', backend: 'codex', remote: { hostId: host.id } });
  const th = rt.createThread({ projectId: 'p1', title: 'T', personaIds: [p.id] });
  const app = codexOnHost(d, { turnLines });
  t.after(() => app.stop());
  const replies = () => store.items(th.id).filter((i) => i.kind === 'agent');
  return { d, rt, store, t: th, f, notes, replies, se: () => arrange.sessionsIn(rt, th.id)[0] };
}

/** Whether Codex on the host has had the nth turn’s turn/start. @param {any} d @param {number} n */
const turnStarted = (d, n) => starts(d).length >= n && d.turns.get(starts(d)[n - 1].turn)?.writes.some((w) => w.includes('turn/start'));

/** The server log’s lines while fn runs. @param {() => Promise<void>} fn */
async function logged(fn) {
  const lines = [];
  const log = console.error;
  console.error = (/** @type {any[]} */ ...a) => lines.push(a.join(' '));
  try {
    await fn();
  } finally {
    console.error = log;
  }
  return lines;
}

test('#2081: the person’s Stop on a remote Codex turn whose host never confirms it says so on the stopped reply, with the runner’s folder', async (t) => {
  const r = codexAgent(t, { remoteStopMs: 100 });
  r.rt.sendMessage(r.t.id, { text: 'Work.' });
  await until(() => turnStarted(r.d, 1), 'turn/start on the host');
  const turn = starts(r.d)[0].turn;
  assert.deepEqual(r.rt.requestStop(r.se().id), { stopped: true });
  await until(() => r.d.stops.length >= 2, 'the stop, then again at the deadline');
  await until(() => r.replies().some((i) => i.note), 'the stopped reply’s note');
  const reply = r.replies().find((i) => i.note);
  assert.equal(reply.status, 'stopped', 'it stays the stopped reply, not a failed one with Retry');
  // It starts as the “Stopped by you at HH:MM” tag it takes the place of does, with the time of the Stop.
  assert.ok(reply.note.startsWith(`Stopped by you at ${clock(reply.stoppedAt)}. 0 s after the Stop, the host hadn’t confirmed`), reply.note);
  assert.match(reply.note, /already has an active writer/);
  assert.ok(reply.note.includes(`~/.postbox-remote/turns/${turn}`), reply.note);
  assert.deepEqual(r.d.stops, [turn, turn], 'both stops went to the stopped turn');
  assert.deepEqual(
    r.notes.filter((n) => n.level === 'blocking'),
    [],
    'nothing asks for the person: Postbox keeps asking the host',
  );
  assert.deepEqual(r.f.calls, []);
});

test('#2081: a stop the person didn’t press, such as a parent closing its child, goes to the server log, not the reply', async (t) => {
  const r = codexAgent(t, { remoteStopMs: 100 });
  r.rt.sendMessage(r.t.id, { text: 'Work.' });
  await until(() => turnStarted(r.d, 1), 'turn/start on the host');
  const turn = starts(r.d)[0].turn;
  const lines = await logged(async () => {
    // As child-close.mjs stops a child whose parent closes it: by 'you', but no Stop pressed on this turn.
    r.rt.stop(r.se().id, { silent: true, by: 'you', jobs: 'stop' });
    await until(() => r.d.stops.length >= 2, 'the stop, then again at the deadline');
    await sleep(50);
  });
  assert.ok(
    lines.some((l) => l.includes(`host turn ${turn}`) && /hadn’t confirmed/.test(l)),
    `the server log names the host turn: ${lines.join('\n')}`,
  );
  assert.deepEqual(
    r.replies().filter((i) => i.note),
    [],
    'the reply says only that it stopped',
  );
  assert.deepEqual(r.f.calls, []);
});

test('#2081: once the Stop’s watchdog has let the next turn start, the old turn’s late deadline reaches only its own reply', async (t) => {
  // The default deadline (20 s) outlasts the runtime’s watchdog (15 s), as on a real host.
  const r = codexAgent(t);
  r.rt.sendMessage(r.t.id, { text: 'Work.' });
  await until(() => turnStarted(r.d, 1), 'turn/start on the host');
  const old = starts(r.d)[0].turn;
  const oldTurnId = r.rt.turns.get(r.se().id).id;
  mock.timers.enable({ apis: ['setTimeout'] });
  /** Waits with mocked timeouts: each pass runs what’s due and moves 1 ms on. @param {() => any} fn @param {string} label */
  const spin = async (fn, label) => {
    for (let i = 0; i < 2000 && !fn(); i++) {
      mock.timers.tick(1);
      await new Promise((ok) => setImmediate(ok));
    }
    assert.ok(fn(), `Timed out waiting for ${label}`);
  };
  try {
    r.rt.requestStop(r.se().id);
    await spin(() => r.d.stops.length === 1, 'the daemon’s stop');
    r.rt.sendMessage(r.t.id, { text: 'Next.' });
    mock.timers.tick(15_000); // the watchdog lets the next turn start (turn-stop.mjs, STOP_WATCHDOG_MS)
    await spin(() => turnStarted(r.d, 2), 'the next turn’s turn/start on the host');
    const next = starts(r.d)[1].turn;
    const running = r.rt.turns.get(r.se().id);
    assert.notEqual(running.id, oldTurnId);
    // What the old turn’s end could change of the new one’s: which turn runs where, its state, the stops it waits on.
    const now = () => {
      const { turn, rtTurn, state, stopping } = r.se().remoteTurn;
      return { turn, rtTurn, remote: state, stopping, state: r.se().state };
    };
    const before = now();
    mock.timers.tick(5_000); // the old turn’s deadline (REMOTE_STOP_MS)
    await spin(() => r.replies().some((i) => i.note), 'the old reply’s note');
    const [noted] = r.replies().filter((i) => i.note);
    assert.equal(noted.turnId, oldTurnId, 'the note is on the stopped turn’s reply');
    assert.ok(noted.note.includes(`~/.postbox-remote/turns/${old}`), noted.note);
    assert.deepEqual(
      r.replies().filter((i) => i.turnId === running.id && (i.note || i.status !== 'streaming')),
      [],
      'the running turn’s reply is untouched',
    );
    assert.equal(r.rt.turns.get(r.se().id), running, 'the new turn still runs');
    assert.equal(running.closed, false);
    assert.deepEqual(now(), before, 'and its session is as it was');
    assert.equal(before.turn, next);
    assert.deepEqual(r.d.stops, [old, old], 'the stop went again to the old host turn only');
  } finally {
    mock.timers.reset();
  }
  assert.deepEqual(r.f.calls, []);
});

test('#2081: a completed turn whose host never confirms its stop is done, and keeps the stop until the host does, so a restart asks again', async (t) => {
  const r = codexAgent(t, { remoteStopMs: 100, turnLines: RECORDED.slice(3) });
  r.rt.sendMessage(r.t.id, { text: 'Say hello.' });
  await logged(() => until(() => r.se()?.remoteTurn?.state === 'done', 'the turn’s end'));
  const { turn } = starts(r.d)[0];
  assert.deepEqual(
    r.replies().map((i) => [i.status, i.note]),
    [['done', undefined]],
    'the reply is as Codex ended it',
  );
  // What a restart reads (turns-restore.mjs asks each of these again).
  assert.deepEqual(
    r.se().remoteTurn.stopping?.map((s) => s.turn),
    [turn],
  );
  r.d.end(turn, { code: null, signal: 'SIGKILL' });
  await until(() => !r.se().remoteTurn.stopping.length, 'the host’s answer');
  assert.equal(r.se().remoteTurn.state, 'done');
  assert.deepEqual(r.f.calls, []);
});

test('#2081: a Stop the host confirms leaves the stopped reply without the note', async (t) => {
  const r = codexAgent(t, { remoteStopMs: 100, stopExit: { code: null, signal: 'SIGINT' } });
  r.rt.sendMessage(r.t.id, { text: 'Work.' });
  await until(() => turnStarted(r.d, 1), 'turn/start on the host');
  const { turn } = starts(r.d)[0];
  const lines = await logged(async () => {
    r.rt.requestStop(r.se().id);
    await until(() => r.d.stops.length === 1 && r.se().remoteTurn.state === 'done', 'the confirmed stop');
    await sleep(200); // past the deadline
  });
  assert.deepEqual(
    r.replies().map((i) => [i.status, i.note]),
    [['stopped', undefined]],
  );
  assert.deepEqual(
    lines.filter((l) => l.includes(turn)),
    [],
    'and the server log says nothing of it',
  );
  assert.deepEqual(r.d.stops, [turn], 'one stop');
  assert.deepEqual(r.f.calls, []);
});
