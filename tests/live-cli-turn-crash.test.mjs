// #1975 slice 2a: a turn Claude Code starts itself (a job’s end, here) whose process exits before its result. The exit
// settles the turn still open, as a failure, as on main a turn whose CLI dies fails. That turn was asked nothing
// (`asked: null`, live-process.mjs’s cliTurn): its failure must not throw out of the process’s close (#2182; found in
// review of #2185), and its reply says it was asked nothing, so Retry doesn’t send the person’s last message again. The stand-in CLI plays background-done (2.1.296), held at the report turn’s init (line 36).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CLI_STARTED } from '../server/turn-marks.mjs';
import { room, until } from './live-process-room.mjs';

test('#1975 a turn the CLI started itself, whose process exits before its result, fails, and its failure doesn’t throw', { timeout: 15_000 }, async () => {
  const r = room(['background-done', 'block'], { pauseAfter: 36, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'the CLI started a turn of its own');
  // Every notice raised from here on, to show the failure raises no alert (found in review of #2188).
  const notices = /** @type {any[]} */ ([]);
  const emit = r.store.emit.bind(r.store);
  r.store.emit = (/** @type {string} */ type, /** @type {any} */ data) => {
    if (type === 'notify') notices.push(data);
    return emit(type, data);
  };
  assert.doesNotThrow(() => {
    r.children[0].emit('exit', 1, null);
    r.children[0].emit('close', 1, null);
  }, 'its failure is settled, not thrown out of the process’s close');
  await until(() => !r.rt.turns.has(r.se.id), 'the exit settled the turn still open');
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process’s record went with its exit');
  const failed = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  assert.equal(failed.length, 1, 'its turn failed, with a reply that says so');
  assert.deepEqual(failed[0].asked, { cli: true }, 'marked as asked nothing: Claude Code started it');
  // The person didn’t ask for it and can’t retry it: no “needs you” (AGENTS.md, “No unactionable alarms”; #2188).
  const needs = r.store.state.sessions[r.se.id].needs;
  assert.notEqual(needs?.itemId, failed[0].id, `no need for it: ${JSON.stringify(needs)}`);
  assert.deepEqual(
    notices.filter((n) => n.level === 'blocking'),
    [],
    'no blocking “reply failed” notice for a turn the person didn’t ask for (AGENTS.md, “No unactionable alarms”)',
  );
  assert.notEqual(r.store.state.sessions[r.se.id].state, 'failed', 'and the agent isn’t held as failed: other agents’ messages still start its turns');
  // Retry has nothing to send: it refuses, and runs no turn, rather than sending the person’s last message again,
  // which would run their background work again (found in review of #2188).
  await assert.rejects(
    async () => r.rt.retry(r.t.id, failed[0].id),
    (e) => e.message === CLI_STARTED,
  );
  await new Promise((done) => setTimeout(done, 30));
  assert.equal(r.spawned.length, 1, 'no new process');
  assert.equal(r.store.item(r.t.id, failed[0].id)?.status, 'failed', 'the reply stays failed, not retried');
});
