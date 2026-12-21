// A temporary agent whose failed reply waits to be tried again, and that the person dismisses, closes as failed, and its
// parent hears why (#2555). The dismiss ended the retry’s wait and set the agent idle, so its close read as a finished
// task, and its parent was told it had done work it never did.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dismissFailed } from '../../server/card-needs.mjs';
import { withTransient } from '../../server/harness-failure.mjs';
import { asked } from './child-asked.mjs';
import { childSession, setup, start, turnsOf, until, waits } from './child-room.mjs';

test('#2555 one whose failed reply waits for a retry, dismissed, closes as failed and its parent hears why', async () => {
  const r = setup();
  r.play.child.push(async () => {
    throw withTransient(new Error('Overloaded.'), 529);
  });
  Object.assign(r.rt.config, { transientRetryMs: [60_000], retryAfter: () => {} });
  start(r);
  await waits(r);
  const se = childSession(r);
  assert.ok(se.autoRetry, 'it waits for its provider');
  dismissFailed(r.rt, se.autoRetry.threadId, se.autoRetry.itemId);
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
  const [result] = r.results();
  assert.doesNotMatch(result, /finished the task you gave it, and has left/);
  assert.match(result, /failed before it finished the task you gave it \(.*Overloaded\. The person dismissed that reply, so it wasn’t tried again\.\)/);
});

// Only a failed reply is a failed turn: a turn whose browser-download card (view_app) or confirmed push failed, and that
// still ended well, finished its task (#2555).
for (const kind of ['viewask', 'allowedcall'])
  test(`#2555 one whose turn had a failed ${kind} line, and ended well, closes as done`, async () => {
    const r = setup();
    r.play.child.push(async (c) => {
      const se = childSession(r);
      r.rt.threads.addItem(se.threadId, { kind, sessionId: se.id, handle: se.handle, turnId: r.rt.turns.get(se.id).id, status: 'failed' });
      c.text('Done.');
    });
    start(r);
    await r.gone();
    assert.equal(r.line().state, 'done');
    await until(() => r.results().length === 1, 'its parent to hear');
    assert.match(r.results()[0], /finished the task you gave it/);
  });

// A turn its CLI started itself, as for a job’s end, doesn’t hold its agent as failed when it fails (#2188), and nobody
// dismissed it: the child gave its result before.
test('#2555 one that gave its result, and whose CLI’s own turn then failed, closes as done', async () => {
  const r = setup();
  const hold = (/** @type {any[]} */ jobs) => r.rt.sessions.update(childSession(r).id, { jobs });
  r.play.child.push(
    async (c) => {
      const se = childSession(r);
      hold([{ id: 'job-1', sessionId: se.id, threadId: se.threadId, command: 'npm test', startedAt: Date.now(), host: { hostId: 'h1', turn: 'ht-1' } }]);
      c.text('The result: 42.');
    },
    async () => {
      r.rt.turns.get(childSession(r).id).kind = 'cli';
      throw new Error('The network dropped.');
    },
  );
  start(r);
  await waits(r);
  r.rt.sendMessage(r.child().child.topicId, { text: `@${childSession(r).handle} go on` });
  await until(() => turnsOf(r, 'child').length === 2 && !r.rt.turns.has(childSession(r).id), 'its CLI’s own turn to fail');
  assert.notEqual(childSession(r).state, 'failed', 'that turn doesn’t hold it as failed');
  r.rt.endJob(childSession(r).id, 'job-1', 'done');
  await r.gone();
  assert.equal(r.line().state, 'done');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /finished the task you gave it.*The result: 42\./);
});

test('#2555 one whose failed reply to a review in a topic thread is dismissed closes as failed', async () => {
  const { r, review } = asked(async (c) => c.text('Started.'));
  r.play.child.push(async () => {
    throw withTransient(new Error('Overloaded.'), 529);
  });
  Object.assign(r.rt.config, { transientRetryMs: [60_000], retryAfter: () => {} });
  await review(topicOf);
  await until(() => childSession(r)?.autoRetry, 'its review’s turn to fail and wait for its provider');
  const { threadId, itemId } = childSession(r).autoRetry;
  assert.equal(r.store.state.threads[threadId].kind, 'topic', 'its reply is in the review’s topic');
  dismissFailed(r.rt, threadId, itemId);
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /failed before it finished the task you gave it \(.*Overloaded\./);
});

/** A topic thread of the conversation, from its first message, for the review. @param {any} r */
const topicOf = (r) => r.rt.startTopic(r.t.id, r.store.items(r.t.id)[0].id).threadId;
