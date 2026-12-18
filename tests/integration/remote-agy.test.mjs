// An Antigravity agent on a host, through the whole pipeline with only ssh and agy replaced (#2315): the real Runtime, host
// manager, install, launcher, daemon, runner, shim and permission hook, as tests/integration/remote-pipeline.test.mjs has
// them for Claude Code, with tests/fixtures/remote/agy-standin.mjs for agy. Its header says what it copies of the real one,
// agy allowing a call whose hook fails among it, so a hook that didn’t reach the person would show here as a command that ran.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../../server/adapters/antigravity-cli.mjs';
import { settleInterrupted } from '../../server/restart-sweep.mjs';
import { Store } from '../../server/store.mjs';
import { signalGroupId } from '../../shared/signal-group.mjs';
import * as arrange from '../arrange.mjs';
import { FIXTURES, gone, until } from './host.mjs';
import { alive, onMachines, standins, TEST } from './remote-pipeline-machines.mjs';
import { blocks, cards, heard, open, postbox, replies, replyText, sentOf, settled, started } from './remote-pipeline-postbox.mjs';

/** Puts the stand-in where agy’s installer puts agy, and gives a Postbox with one Gemini agent on the host. */
async function gemini(m, postboxes, { store = new Store(null), mode = 'auto', tools = [] } = {}) {
  const bin = join(m.home, '.local', 'bin', 'agy');
  mkdirSync(dirname(bin), { recursive: true });
  writeFileSync(bin, `#!/bin/sh\nexec '${process.execPath}' '${join(FIXTURES, 'agy-standin.mjs')}' "$@"\n`);
  chmodSync(bin, 0o755);
  return postbox(m, postboxes, store, {
    adapter: (f) =>
      new AntigravityCliAdapter({ bin: 'agy', workRoot: '/tmp/pb-remote-never', spawnImpl: f.spawnImpl, kill: f.kill, listProcesses: f.listProcesses }),
    persona: { handle: 'gem', backend: 'antigravity-cli', model: 'gemini-4-hydrogen-low' },
    patch: { permissionMode: mode, tools },
  });
}

/**
 * The folders agy started in on the host, one a conversation, and what’s left in each. The host removes such a folder
 * once it’s empty (cleanup-plugin.mjs), which can fall between the list and the read of it: one gone is empty. It did,
 * once in a full check on main (ENOENT, scandir). @param {any} m @param {(dir: string) => string[]} [read]
 */
const startFolders = (m, read = readdirSync) =>
  read(join(m.home, 'postbox-work'))
    .filter((f) => f.startsWith('agy.'))
    .map((f) => {
      try {
        return read(join(m.home, 'postbox-work', f));
      } catch (e) {
        if (/** @type {any} */ (e).code === 'ENOENT') return [];
        throw e;
      }
    });

test('a start folder the host removes between the scan’s list and its read counts as empty', () => {
  const home = mkdtempSync(join(tmpdir(), 'pb-agy-scan-'));
  const work = join(home, 'postbox-work');
  mkdirSync(join(work, 'agy.pe_1.se_1'), { recursive: true });
  // The host’s sweep, at the worst moment: just after the list.
  const read = (/** @type {string} */ dir) => {
    const names = readdirSync(dir);
    if (dir === work) rmSync(join(work, 'agy.pe_1.se_1'), { recursive: true });
    return names;
  };
  assert.deepEqual(startFolders({ home }, read), [[]]);
  rmSync(home, { recursive: true });
});

const run = async (m, p, text) => {
  const s = await started(m, p, text);
  await heard(m, s.run.pid, 'end');
  await settled(p);
  return s;
};

test('#2315 a Gemini agent on a host shows a block through the shim, and remembers its conversation on its next turn', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    const first = await run(m, p, 'Please remember:marigold and show a block');
    const { start } = first.run;
    assert.ok(!start.argv.some((a) => a.includes('marigold')), 'the message isn’t in the process’s arguments');
    assert.ok(start.argv.includes('--dangerously-skip-permissions') && start.hooks, 'the hook decides');
    assert.match(start.rules, /You’re on a remote host/);
    // It starts in a folder of its conversation’s own, and works in the agent’s.
    assert.match(start.cwd, /\/postbox-work\/agy\.[\w.-]+$/);
    assert.equal(start.argv[start.argv.indexOf('--add-dir') + 1], p.se().remoteTurn.folder);
    await until(() => blocks(p).length === 1, 'the block');

    const second = await run(m, p, 'Please recall');
    assert.equal(second.run.start.cwd, start.cwd, 'the conversation’s folder is the same');
    assert.match(replyText(p), /The word is marigold\./);
    assert.ok(second.run.start.hooks && second.run.start.rules, 'the second turn had its plugin, though the first’s was still being removed');
    await until(() => startFolders(m).flat().length === 0, 'the plugin to go with the turn');
    assert.deepEqual(p.f.calls, [], 'nothing ran on this computer');
  }),
);

test('#2315 with Shell off, a routine command runs, one that isn’t asks the person, and a refusal stops it', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    const routine = await run(m, p, 'Please touch:routine.txt');
    assert.ok(existsSync(join(routine.run.start.cwd, 'routine.txt')), 'a routine command in its own folder');
    assert.equal(cards(p).length, 0, 'with no card');
    const s = await started(m, p, 'Please run:made.txt');
    const card = await until(() => cards(p).find((c) => c.status === 'open'), 'the card');
    assert.equal(card.input.command, "sh -c 'touch made.txt'");
    p.rt.resolvePermission(p.t.id, card.id, 'deny');
    await heard(m, s.run.pid, 'end');
    await settled(p);
    assert.match(replyText(p), /It was refused\./);
    assert.ok(!existsSync(join(s.run.start.cwd, 'made.txt')), 'the command didn’t run');

    const again = await started(m, p, 'Please run:made.txt');
    const second = await until(() => cards(p).find((c) => c.status === 'open'), 'the second card');
    p.rt.resolvePermission(p.t.id, second.id, 'allow');
    await heard(m, again.run.pid, 'end');
    await settled(p);
    assert.ok(existsSync(join(again.run.start.cwd, 'made.txt')), 'allowed, it runs');
  }),
);

test('#2315 in Run everything with Web off, Shell off refuses a command on the host with no card', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes, { mode: 'bypass' });
    const s = await run(m, p, 'Please run:made.txt');
    assert.equal(cards(p).length, 0);
    assert.match(replyText(p), /It was refused\./);
    assert.ok(!existsSync(join(s.run.start.cwd, 'made.txt')));
  }),
);

test('#2315 a host whose permission hook doesn’t answer starts nothing: agy would allow every call', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    await run(m, p, 'Please recall');
    // The daemon is up; a module the hook imports breaks after that.
    writeFileSync(join(dirname(m.paths.shim), 'agy-auto.mjs'), 'export {};\n');
    p.rt.sendMessage(p.t.id, { text: 'Please run:made.txt' });
    const failed = await until(() => replies(p).find((i) => i.status === 'failed'), 'the turn to fail', 20_000);
    assert.match(failed.error, /permission hook didn’t answer on this host/);
    assert.equal(standins(m).length, 1, 'agy didn’t start again');
    assert.deepEqual(startFolders(m).flat(), [], 'no plugin is left');
  }),
);

test('#2315 Stop ends agy on the host, with its shim, and its plugin goes', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    const s = await started(m, p, 'Please gate');
    await heard(m, s.run.pid, 'gate');
    const shim = (await heard(m, s.run.pid, 'shim')).pid;
    p.rt.stop(p.se().id, { by: 'you' });
    await heard(m, s.run.pid, 'sigint');
    await settled(p);
    await until(() => [s.runner, s.run.pid, shim].every(gone), 'the turn’s processes to exit', 15_000);
    assert.ok(replies(p).some((i) => i.status === 'stopped'));
    await until(() => startFolders(m).flat().length === 0, 'the plugin to go');
  }),
);

test('#2315 the link drops while it works and comes back: the turn ran on, and the reply is whole, nothing twice', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    const s = await started(m, p, 'Please gate block');
    await heard(m, s.run.pid, 'gate');
    const link = m.sessions.filter((x) => x.attach).at(-1);
    m.delay = 1000;
    const written = standins(m).at(-1)?.out.length ?? 0;
    assert.ok(signalGroupId(/** @type {number} */ (link?.child.pid), 'SIGKILL', process.kill));
    await until(() => arrange.hostStatus(p.rt, p.host.id).state !== 'connected', 'the link to see the drop');
    await until(() => (standins(m).at(-1)?.out.length ?? 0) > written + 200, 'the turn to write on with nobody connected');
    assert.ok(alive(s.run.pid));
    // The rest of the turn, its block too, happens with nobody connected.
    open(m);
    await heard(m, s.run.pid, 'end');
    await until(() => arrange.hostStatus(p.rt, p.host.id).state === 'connected', 'the link to come back', 20_000);
    await settled(p);
    assert.equal(p.se().remoteTurn.state, 'done');
    const said = JSON.parse(standins(m).at(-1)?.out.trim().split('\n').at(-1) ?? '{}').result.response;
    assert.equal(replyText(p), said);
    await until(() => blocks(p).length === 1, 'the block');
    assert.equal(sentOf(m, 'start').length, 1);
  }),
);

test('#2315 Postbox restarts while it works: the turn is read again from the start, and the next one remembers', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const store = new Store(null);
    const first = await gemini(m, postboxes, { store });
    const s = await started(m, first, 'Please remember:heron gate');
    await heard(m, s.run.pid, 'gate');
    await first.done();
    const p = await gemini(m, postboxes, { store });
    settleInterrupted(p.rt);
    for (const [threadId, list] of Object.entries(store.state.items))
      for (const it of list) if (it.status === 'streaming') arrange.setItem(p.rt, threadId, it.id, { status: 'stopped' });
    p.rt.restoreRemoteTurns();
    arrange.watchHosts(p.rt);
    open(m);
    await heard(m, s.run.pid, 'end');
    await settled(p);
    await until(() => p.se().remoteTurn.state === 'done', 'the turn to end');
    assert.equal(replyText(p), JSON.parse(standins(m).at(-1)?.out.trim().split('\n').at(-1) ?? '{}').result.response);
    assert.equal(sentOf(m, 'start').length, 1, 'attached, not started again');
    await run(m, p, 'Please recall');
    assert.match(replyText(p), /The word is heron\./);
  }),
);

test('#2315 an agent that moved to the host starts its conversation over there once, and says so', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    // A conversation this computer’s agy had.
    p.rt.sessions.update(p.se().id, () => ({ backendState: { agySessionId: '00000000-0000-4000-8000-000000000001' } }));
    p.rt.sendMessage(p.t.id, { text: 'Please recall' });
    await until(() => standins(m).length === 2 && standins(m)[1].has('end'), 'the second run', 20_000);
    await settled(p);
    assert.ok(standins(m)[0].start.argv.includes('--conversation'));
    assert.ok(!standins(m)[1].start.argv.includes('--conversation'));
    assert.match(replyText(p), /The word is nothing\./);
  }),
);

test('#2315 a block’s answer starts a turn on the host, which does nothing the person asked for earlier', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    const first = await run(m, p, 'Please block touch:early.txt');
    await until(() => blocks(p).length === 1, 'the block');
    const early = join(first.run.start.cwd, 'early.txt');
    assert.ok(existsSync(early));
    rmSync(early);
    await p.rt.act(p.t.id, blocks(p)[0].id, 'choose', { selected: ['a'] });
    const second = await until(() => standins(m)[1], 'the turn it starts', 20_000);
    await heard(m, second.pid, 'end');
    await settled(p);
    assert.ok(!existsSync(early), 'the earlier command isn’t run again');
  }),
);

test('#2367 a turn that runs out of quota on the host is marked so, with when it comes back, and nothing else of its log crosses', TEST, () =>
  onMachines({}, async (m, postboxes) => {
    const p = await gemini(m, postboxes);
    const before = Date.now();
    p.rt.sendMessage(p.t.id, { text: 'Please quota' });
    const until_ = await until(() => p.se()?.quota?.until, 'the agent to wait for its quota', 20_000);
    const wait = (2 * 60 + 31) * 60_000 + 44_000;
    assert.ok(until_ >= before + wait && until_ <= Date.now() + wait, 'when agy said it resets');
    const ended = m.sessions.flatMap((s) => s.got).filter((x) => x.type === 'ended');
    assert.match(ended.at(-1).error, /^AGY_ERROR: \{/);
    assert.ok(!JSON.stringify(m.sessions.flatMap((s) => s.got)).includes('a line of its own'));
  }),
);
