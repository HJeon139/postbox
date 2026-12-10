// #1975 slice 2a: a turn Claude Code starts itself (a job’s end, here) whose process exits before its result. The exit
// settles the turn still open, as a failure, as on main a turn whose CLI dies fails. That turn was asked nothing
// (`asked: null`, live-process.mjs’s cliTurn), and its failure must not throw out of the process’s close (#2182; found
// in review of #2185). The stand-in CLI plays background-done (2.1.296), held at the report turn’s init (line 36).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { room, until } from './live-process-room.mjs';

test('#1975 a turn the CLI started itself, whose process exits before its result, fails, and its failure doesn’t throw', { timeout: 15_000 }, async () => {
  const r = room(['background-done', 'block'], { pauseAfter: 36, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'the CLI started a turn of its own');
  assert.doesNotThrow(() => {
    r.children[0].emit('exit', 1, null);
    r.children[0].emit('close', 1, null);
  }, 'its failure is settled, not thrown out of the process’s close');
  await until(() => !r.rt.turns.has(r.se.id), 'the exit settled the turn still open');
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process’s record went with its exit');
  const failed = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  assert.equal(failed.length, 1, 'its turn failed, with a reply that says so');
  assert.equal(failed[0].asked, null, 'asked nothing, it has nothing for Retry to send again');
});
