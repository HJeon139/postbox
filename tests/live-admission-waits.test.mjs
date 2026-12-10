// #1975, slice 2, part 2b-i: what keeps a message out of a Claude Code process that outlived its turn, found in the
// integrator’s review of #2172. Each changes one argument a process started for the message would have, or the backend
// that would run it, and the message waits for the exit (designs/508/1975-live-process.md, “Which message enters a live
// process”). Through the normal turn path, on the idle room live-admission-room.mjs describes.

import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { sameProcess } from '../server/adapters/claude-admit.mjs';
import * as arrange from './arrange.mjs';
import { idleProcess, lines, waits } from './live-admission-room.mjs';
import { sleep } from './live-process-room.mjs';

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
