// A temporary agent whose turn failed while something held it closes once that hold ends, with no turn of its own (#2548):
// a job on its host, or a quota mark a peer put on it. Nothing checked it again, so it stayed, and its parent was never told.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { onJobs } from '../../server/remote/turns-jobs.mjs';
import { outOfQuota } from '../../server/turn-quota.mjs';
import { asked } from './child-asked.mjs';
import { childSession, sessionOf, waits } from './child-room.mjs';

test('#2548 one that failed with a job running on its host closes once the host says it ended, and its parent hears', async () => {
  const { r, review, alerts } = asked(async () => {
    const se = childSession(r);
    const job = { id: 'job-1', sessionId: se.id, threadId: se.threadId, command: 'npm test', startedAt: Date.now(), host: { hostId: 'h1', turn: 'ht-1' } };
    r.rt.sessions.update(se.id, { jobs: [job] });
    throw new Error('The model isn’t available.');
  });
  await review();
  await waits(r);
  assert.deepEqual(alerts, [`@${childSession(r).handle}’s reply failed`], 'one held by its job alerts the person once');
  onJobs(r.rt.remote, 'h1', 'ht-1', []);
  await r.gone();
  assert.equal(r.line().state, 'failed');
  assert.equal(r.results().length, 1);
  assert.match(r.results()[0], /failed before it finished the task you gave it \(The model isn’t available\.\)/);
  assert.equal(alerts.length, 1, 'the person isn’t alerted again');
});

test('#2548 one that failed while a peer’s quota mark held it closes at the reset, with nothing to send again', async () => {
  const { r, review } = asked(async () => {
    // Its parent, on the same quota, ran out: the mark, with its reset, is on the child too (turn-quota.mjs, outOfQuota).
    outOfQuota(r.rt, sessionOf(r, 'planner'), Date.now() + 300, r.t.id);
    throw new Error('The model isn’t available.');
  });
  await review();
  await waits(r);
  assert.ok(childSession(r).quota?.until, 'the peer’s mark holds it');
  await r.gone();
  assert.equal(r.line().state, 'failed');
  const result = r.rt.delivery.inbox(sessionOf(r, 'planner').id).filter((/** @type {any} */ e) => e.source === 'result');
  assert.equal(result.length, 1);
  assert.match(result[0].text, /failed before it finished the task you gave it \(The model isn’t available\.\)/);
});

test('#2548 one that failed as its host’s link was lost closes once that turn no longer waits to be attached', async () => {
  const { r, review, alerts } = asked(async () => {
    r.rt.running.awaitAttach(childSession(r).id, 'h1');
    throw new Error('The model isn’t available.');
  });
  await review();
  await waits(r);
  assert.equal(alerts.length, 1, 'the person is told, as for any agent');
  // Nothing restores that turn any more, so it no longer waits (remote/turns.mjs, noteAttach).
  r.rt.remote.noteAttach(childSession(r).id);
  await r.gone();
  assert.equal(r.line().state, 'failed');
  assert.equal(r.results().length, 1);
});
