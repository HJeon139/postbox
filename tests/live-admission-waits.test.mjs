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
