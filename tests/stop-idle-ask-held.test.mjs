// #2846: a refused answer to the idle Stop’s question clears only the question it answered. A newer question held
// behind a commit is the session’s as written, so the old answer’s clear, queued after it, must not erase it (#601’s
// rule: a read that decides a write reads pending).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitingOnProcess } from '../server/live-process.mjs';
import * as arrange from './arrange.mjs';
import { heldStore, setup } from './stop-reply-fixture.mjs';

test('#2846 a refused idle answer leaves a newer question held behind a commit', async () => {
  const h = await heldStore();
  const { rt, t, se } = await setup(async () => {}, h.store);
  // Idle, its process running on past its last turn with a job (live-process.mjs).
  const execution = rt.running.openExecution(se.id);
  execution.outlived = true;
  execution.asker = { id: 'turn_a', sessionId: se.id, threadId: t.id };
  execution.control.stop = () => {};
  arrange.setSession(rt, se.id, { jobs: [{ id: 'job1', label: 'Run the UAT', command: 'node uat.mjs', state: 'running' }] });
  waitingOnProcess(rt, se.id, execution);
  const first = rt.requestStop(se.id, {}).ask;
  assert.equal(first?.idleAfter, 'turn_a', 'the idle Stop asks about the process after turn_a');
  await h.store.flush();
  // A turn runs and ends in the process. Then, while a commit waits for its sync, Stop asks again.
  execution.asker = { id: 'turn_b', sessionId: se.id, threadId: t.id };
  h.hold();
  const commit = h.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  assert.equal(rt.requestStop(se.id, {}).ask?.idleAfter, 'turn_b', 'it asks about the process after turn_b');
  assert.equal(h.store.state.sessions[se.id].stopAsk?.idleAfter, 'turn_a', 'the newer question is held');
  // The first question’s answer arrives: refused, it clears only its own question.
  assert.deepEqual(rt.requestStop(se.id, { jobs: 'stop', idleAfter: 'turn_a' }), { stopped: false, ended: true });
  h.release();
  await commit;
  await h.store.flush();
  assert.equal(rt.s.sessions[se.id].stopAsk?.idleAfter, 'turn_b', 'the newer question stays');
  assert.equal(execution.retiring, false, 'nothing was stopped');
  await h.store.close();
});
