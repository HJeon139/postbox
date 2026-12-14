// An ask to review that comes to nothing (#2221, designs/review-state.md, “An ask that comes to nothing”): however it
// ended, the reviewer’s author hears so once. Rows 3a.23 to 3a.26 of its cases.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { dismissFailed } from '../server/card-needs.mjs';
import { withTransient } from '../server/harness-failure.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Store } from '../server/store.mjs';
import { HOP_LIMIT } from '../shared/limits.mjs';
import { reviewState } from '../shared/review-states.mjs';
import { heldTurns, room, WHY } from './review-required-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

/** What its author is told at its next turn, without waking it. @param {any} s @returns {string[]} */
const notices = (s) => (s.se('author').context ?? []).filter((/** @type {string} */ x) => /plan/.test(x));

test('3a.23 a turn that ends with no word on the review wakes its author, once; a newer ask behind it doesn’t', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.end('critic');
  const told = s.told('no_review');
  assert.equal(told.length, 1);
  assert.match(
    formatMessage(told[0]),
    /critic didn’t review “plan” \(revision 1\) when asked\. Its reply may say why, or hold its review: read it, then @-mention it to ask/,
  );
  assert.equal(s.item().asked[s.who('critic')], 'unanswered');
  await s.done();
  assert.equal(s.told('no_review').length, 1);

  const newer = room({ required: ['critic'] });
  await newer.settle();
  await newer.revise();
  await newer.end('critic');
  assert.deepEqual([newer.asks().critic, newer.told('no_review').length], [2, 0]);
  await newer.review('critic', 'comment', WHY);
  await newer.done();
  assert.equal(newer.told('no_review').length, 0, 'a comment hands it back, and is an answer');
});

test('3a.23 a review of one revision doesn’t answer for the next: its ask taken out of the queue, the author is told', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.tools('critic').review_block({ blockId: 'plan', verdict: 'request_changes', comments: WHY });
  await s.revise();
  const waiting = s.rt.delivery.waiting(s.se('critic').id).find((/** @type {any} */ e) => e.source === 'rereview');
  s.rt.cancelQueued(s.t.id, waiting.id);
  await s.end('critic');
  await s.done();
  assert.equal(s.item().asked[s.who('critic')], 'unanswered');
  assert.equal(s.told('no_review').length, 1);
});

test('3a.23a one that only resolves its comments gave no verdict, and its author hears that once', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.address();
  await s.settle();
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', resolve: ['critic-1'] })).ok, true);
  await s.end('critic');
  await s.done();
  assert.deepEqual([s.told('review').length, s.told('no_review').length], [2, 0]);
  assert.match(formatMessage(s.told('review')[1]), /waits on critic/);
});

test('3a.24, 3a.24c a failed turn tells the author, not while Postbox tries again, and once its tries are called off', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.end('critic', new Error('It broke.'));
  assert.equal(s.told('no_review').length, 1);
  await s.done();

  const again = room({ required: ['critic'], config: { retryAfter: () => {} } });
  await again.settle();
  await again.end('critic', withTransient(new Error('Overloaded.'), 529));
  assert.ok(again.se('critic').autoRetry);
  assert.equal(again.told('no_review').length, 0);
  const failed = again.store.items(again.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  dismissFailed(again.rt, again.t.id, failed.id);
  await again.settle();
  assert.equal(again.told('no_review').length, 1);
  await again.done();
});

test('3a.24a a failed agent is asked all the same, and reviews once its failure is dismissed', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('critic', 'approve');
  await s.review('perf', 'request_changes', WHY);
  s.rt.sendMessage(s.t.id, { text: '@perf go on' });
  await s.settle();
  await s.end('perf', new Error('It broke.'));
  const r = await s.address();
  assert.match(r.message, /perf can’t start: its last turn failed, and is asked once it recovers\./);
  await s.settle();
  assert.equal(s.asks().perf, 1);
  const failed = s.store.items(s.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed');
  dismissFailed(s.rt, s.t.id, failed.id);
  await s.settle();
  assert.equal(s.asks().perf, 2);
  await s.review('perf', 'approve');
  assert.equal(reviewState(s.item()), 'accepted');
  await s.done();
});

test('3a.24b two restarts lose the ask: the author is told as Postbox starts', async () => {
  const dir = tempDir('pb-ask-lost-');
  const first = await new Store(dir).load();
  const s = room({ required: ['critic'], store: first });
  await s.settle();
  assert.equal(s.asks().critic, 1);
  let store = first;
  /** @type {any[]} */
  let heard = [];
  for (let i = 0; i < 2; i++) {
    await store.flush();
    await store.close();
    store = await new Store(dir).load();
    const again = heldTurns(store);
    heard = again.heard;
    settleInterrupted(again.rt);
    again.rt.drainAll();
    await s.settle();
    // The first restart asks once more; the second finds that ask lost too.
    assert.deepEqual(
      [heard.map((h) => h.message.event?.action), store.items(s.t.id).find((x) => x.kind === 'block')?.asked[s.who('critic')]],
      i ? [['no_review'], 'unanswered'] : [['rereview'], 'waits'],
    );
  }
  await store.flush();
  await store.close();
});

test('3a.25 the person’s Stop, or taking the ask out of the queue: the author reads so at its next turn, and isn’t woken', async () => {
  for (const how of ['stop', 'remove']) {
    const s = room({ required: ['critic'] });
    await s.settle();
    if (how === 'stop') s.rt.stop(s.se('critic').id, { by: 'you' });
    else {
      await s.review('critic', 'request_changes', WHY);
      await s.done();
      s.rt.sendMessage(s.t.id, { text: '@critic go on' });
      await s.settle();
      await s.address();
      s.rt.cancelQueued(s.t.id, s.rt.delivery.waiting(s.se('critic').id).find((/** @type {any} */ e) => e.source === 'rereview').id);
    }
    await s.settle();
    assert.equal(s.item().asked[s.who('critic')], 'unanswered', how);
    assert.deepEqual([s.told('no_review').length, notices(s)], [0, ['[Postbox] critic was stopped before it reviewed plan. To ask again, @-mention it.']], how);
    await s.done();
  }
});

test('3a.24 a turn Postbox stopped, as one that hung on its host, wakes the author: nobody else would', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  s.rt.stop(s.se('critic').id, { by: 'hung', why: 'No output for 10 min.' });
  await s.settle();
  assert.deepEqual([s.told('no_review').length, notices(s)], [1, []]);
  await s.done();
});

test('3a.24 a host turn that goes on by itself isn’t over: the author is told only if it never does', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  let back = true;
  s.rt.remote.comesBack = () => back;
  await s.end('critic', Object.assign(new Error('Interrupted.'), { remote: { state: 'interrupted' } }));
  assert.deepEqual([s.told('no_review').length, s.item().asked[s.who('critic')]], [0, 'waits']);
  back = false;
  dismissFailed(s.rt, s.t.id, s.store.items(s.t.id).findLast((/** @type {any} */ i) => i.kind === 'agent' && i.status === 'failed').id);
  await s.settle();
  assert.equal(s.told('no_review').length, 1);
  await s.done();
});

test('only the author is told to ask again: the next reviewer, and another reader, are told the fact alone', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.end('critic');
  const r = await s.review('perf', 'approve');
  assert.match(r.message, /critic didn’t review it when asked\.$/);
  assert.match((await s.update({ title: 'b.md' })).message, /critic didn’t review it when asked: @-mention it to ask again\./);
  await s.done();
});

test('3a.26 at the chain’s cap nobody is asked: the author is told, and the next change asks', async () => {
  const s = room({ shown: false });
  s.rt.threads.patch(s.t.id, { hops: HOP_LIMIT });
  const r = s.show({ required: ['critic'] });
  await s.settle();
  assert.deepEqual([s.asks().critic, s.item().asked], [0, {}]);
  assert.match(r.message, /critic wasn’t asked: the next change to the review asks\./);
  assert.match(notices(s)[0], /critic wasn’t asked to review plan: agents in this conversation woke each other/);
  s.rt.threads.patch(s.t.id, { hops: 0 });
  await s.update({ title: 'b.md' });
  await s.settle();
  assert.equal(s.asks().critic, 1);
  await s.done();
});
