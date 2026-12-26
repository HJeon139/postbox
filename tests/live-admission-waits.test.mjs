// #1975, slice 2, part 2b-i: what keeps a message out of a Claude Code process that outlived its turn, found in the
// integrator’s review of #2172. Each changes one argument a process started for the message would have, or the backend
// that would run it, and the message waits for the exit (designs/508/1975-live-process.md, “Which message enters a live
// process”). Through the normal turn path, on the idle room live-admission-room.mjs describes.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sameProcess } from '../server/adapters/claude-admit.mjs';
import * as arrange from './arrange.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { idleProcess, lines, RECORDING, waits } from './live-admission-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';
import { tempDir } from './temp-dirs.mjs';

test('#1975 a message with an attached file waits for the exit: its Read rule is an argument the process lacks', { timeout: 15_000 }, async () => {
  await waits(
    (r) => {
      r.rt.assets.attachmentPath = () => '/tmp/notes.txt';
    },
    { kind: 'user', text: 'Read the notes.', attachments: [{ kind: 'file', name: 'notes.txt' }] },
  );
});

test('#1975 a message after the agent moved to another backend isn’t written into the Claude Code process', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  // Moved while the process was idle, on the same model name, so its arguments alone would still match.
  const persona = r.store.state.personas[r.se.personaId];
  r.store.emit('persona', { ...persona, backend: 'kiro' });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn began');
  assert.equal(/** @type {any} */ (r.rt.running.executionOf(r.se.id)).held.length, 1, 'it waits for the exit');
  r.go();
});

test('#1975 a changed permission mode waits for the exit (--permission-mode): Auto to Bypass', { timeout: 15_000 }, async () => {
  // Auto and Bypass are the modes left (permission-modes.mjs); a retired one is stored as Auto, which changes nothing.
  await waits((r) => r.rt.personas.update(r.se.personaId, { permissionMode: 'bypass' }));
});

test('#1975 a folder added for the conversation waits for the exit (--add-dir)', { timeout: 15_000 }, async () => {
  await waits((r) => arrange.setSession(r.rt, r.se.id, { addDirs: [tmpdir()] }));
});

test('#1975 a conversation ask rule waits for the exit (--settings)', { timeout: 15_000 }, async () => {
  await waits((r) => arrange.setSession(r.rt, r.se.id, { rules: { allow: [], ask: ['Bash'], deny: [] } }));
});

test('#1975 an MCP server turned off waits for the exit (--settings)', { timeout: 15_000 }, async () => {
  await waits((r) => r.rt.personas.update(r.se.personaId, { mcpOff: ['github'] }));
});

test('#1975 Isolated waits for the exit (--setting-sources)', { timeout: 15_000 }, async () => {
  await waits((r) => r.rt.personas.update(r.se.personaId, { usesHostSetup: false }));
});

// A setting changes more than one argument (Bypass drops the permission-prompt tool too; Isolated drops
// --strict-mcp-config), so each of these is held here alone: arguments that differ only in it are another process.
test('#1975 arguments that differ only in one value of the comparison are another process', () => {
  const base = ['-p', '--resume', 's1', '--setting-sources', 'user,project,local', '--settings', '{}', '--permission-mode', 'auto', '--add-dir', '/a'];
  const swap = (/** @type {string} */ flag, /** @type {string} */ value) => base.map((a, i) => (base[i - 1] === flag ? value : a));
  assert.equal(sameProcess(base, [...base]), true);
  for (const [flag, value] of [
    ['--permission-mode', 'bypassPermissions'],
    ['--setting-sources', 'project,local'],
    ['--settings', '{"permissions":{"ask":["Bash"]}}'],
    ['--add-dir', '/b'],
  ])
    assert.equal(sameProcess(base, swap(flag, value)), false, flag);
});

// The job ends (lines 20 to 22) with its report owed, and the CLI holds there until `go`, before the report’s init (23).
test('#1975 a message while a report is owed waits: the report’s turn isn’t credited to it', { timeout: 15_000 }, async () => {
  const recording = fixture(RECORDING);
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([[...recording.slice(0, 12), ...recording.slice(19)], 'block'], { pauseAfter: 15, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the job ended with its report owed');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  go(); // the report’s turn (init 23 to result 25), then the exit, since no other job runs
  await until(() => r.spawned.length === 2, 'it started a process of its own at the exit');
  assert.match(r.spawned[1].stdin, /And then this\./);
});

test('#1975 in UAT recording mode, a message written into the process records its prompt, as a first turn’s is (#1528)', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const file = join(tempDir('pb-live-prompts-'), 'prompts.jsonl');
  r.rt.config.promptsFile = file;
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Please acknowledge.' });
  await until(() => existsSync(file) && readFileSync(file, 'utf8').includes('Please acknowledge.'), 'the written prompt was recorded');
  // Its guide once, then the prompt (turn-prompt.mjs).
  const recorded = readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  assert.ok(
    recorded.some((l) => l.type !== 'guide' && JSON.stringify(l).includes('Please acknowledge.')),
    'the prompt line',
  );
  r.go();
});

// One rule decides which messages may use the process, for enters() and for runTurn alike (live-admit.mjs, mayUse):
// found in review of #2172, where an agent moved to a host was admitted, then failed at the turn’s start.
test('#1975 a message after the agent moved to a host waits for the exit, and doesn’t fail', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const persona = r.store.state.personas[r.se.personaId];
  r.store.emit('persona', { ...persona, remote: { hostId: 'h_elsewhere' } });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn began');
  assert.equal(/** @type {any} */ (r.rt.running.executionOf(r.se.id)).held.length, 1, 'it waits for the exit');
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').length, 0, 'no failed reply');
});

test('#1975 a message the process turns away at the write goes back, never taken: one with no inbox entry waits for the exit', {
  timeout: 15_000,
}, async () => {
  const r = await idleProcess();
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  // The process changed between the check and the write: it admits the probe, then refuses the turn.
  const admit = execution.control.admit;
  let asked = 0;
  execution.control.admit = (/** @type {any[]} */ ...a) => (++asked === 1 ? admit(...a) : null);
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Not an inbox entry.' });
  await until(() => asked >= 2 && !r.rt.turns.has(r.se.id), 'the turn began, and ended at the write');
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing was written');
  assert.equal(execution.held.length, 1, 'the message waits for the exit');
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').length, 0, 'no failed reply');
  r.go();
  await until(() => r.spawned.length === 2, 'it started a process of its own at the exit');
  assert.match(r.spawned[1].stdin, /Not an inbox entry\./);
});

// Found in review of #2172: if the check and the write disagree, a refused message put back would be admitted, written
// and refused again without end. After one refusal, the process takes no message, and every later one waits for its exit.
test('#1975 after one refusal at the write, the process takes no message: the put-back one waits, asked once', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const execution = /** @type {any} */ (r.rt.running.executionOf(r.se.id));
  // The check always says yes; the write always says no, as a probe and a real context that disagree would.
  const admit = execution.control.admit;
  let writes = 0;
  execution.control.admit = (/** @type {any} */ session, /** @type {any} */ message, /** @type {any} */ ctx) => {
    if (!ctx.live) return admit(session, message, ctx); // the probe has no live hooks; a begun turn’s context does
    writes++;
    return null;
  };
  r.rt.sendMessage(r.t.id, { text: '@coder please acknowledge' });
  await until(() => writes >= 1, 'its turn began, and was refused at the write');
  await until(() => !r.rt.turns.has(r.se.id), 'its turn ended');
  await sleep(50);
  assert.equal(writes, 1, 'not written again: it isn’t admitted after the refusal');
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing was written');
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').length, 0, 'no failed reply');
  r.go();
  await until(() => r.spawned.length === 2, 'it started a process of its own at the exit');
  assert.match(r.spawned[1].stdin, /please acknowledge/);
});

// runTurn’s own refusal, held though nothing should reach it: the check before the turn (enters) and the one at its
// start (runTurn) read one rule, so they can disagree only if it changes between them. Here the placement says the
// agent runs here for the check and the turn’s start, then elsewhere when runTurn reads it (found in review of #2172).
test('#1975 a message runTurn finds it may not write into the process goes back, and no second process starts', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  const placement = r.rt.placement;
  const real = placement.registeredAdapter.bind(placement);
  let calls = 0;
  placement.registeredAdapter = (/** @type {any} */ persona) => (++calls <= 2 ? real(persona) : { ...real(persona), name: 'elsewhere' });
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await until(() => calls >= 3 && !r.rt.turns.has(r.se.id), 'its turn began, and runTurn turned it away');
  placement.registeredAdapter = real;
  await sleep(20);
  assert.equal(r.spawned.length, 1, 'no second process beside the live one');
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing was written');
  assert.equal(/** @type {any} */ (r.rt.running.executionOf(r.se.id)).held.length, 1, 'it waits for the exit');
  r.go();
});
