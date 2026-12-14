// Whose turn a review is, and asking each reviewer once (#2221, designs/review-state.md, “Whose turn it is, and asking”):
// rows 3a.2, 3a.14 to 3a.21 and 3a.34 of its cases. An ask that comes to nothing is in review-asks-lost.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { awaitsOf, reviewState, waitsOn } from '../shared/review-states.mjs';
import { room, WHY } from './review-required-fixture.mjs';

test('3a.2 both agents it names are asked at once, for a first look, with no @-mention, and nothing needs the person', async () => {
  const s = room({ required: ['critic', 'perf', 'you'] });
  await s.settle();
  assert.deepEqual([s.asks(), s.need(), s.rang], [{ critic: 1, perf: 1 }, null, []]);
  const said = formatMessage(s.heard.find((/** @type {any} */ h) => h.handle === 'critic').message);
  assert.match(
    said,
    /^\[Postbox\] @author asks you to review “plan” \(revision 1\)\. perf reviews it too, and the person once you both approve\.\nRead it with read_message \{ id: "it_/,
  );
  assert.match(said, /call review_block with revision: 1 and your verdict/);
  await s.done();
});

test('3a.14 changed content asks the one that objected; once it approves, those whose approval it cleared; then the person', async () => {
  const s = room({ required: ['critic', 'perf', 'you'] });
  await s.settle();
  await s.review('perf', 'approve');
  await s.review('critic', 'request_changes', WHY);
  await s.done();
  assert.deepEqual([reviewState(s.item()), waitsOn(s.item())], ['rejected', 'author']);
  const r = await s.revise();
  assert.match(r.message, /to revision 2.*It waits on critic\. perf and the person haven’t reviewed this revision yet\./);
  await s.settle();
  assert.deepEqual(s.asks(), { critic: 2, perf: 1 });
  const said = formatMessage(s.heard.findLast((/** @type {any} */ h) => h.handle === 'critic').message);
  assert.match(said, /revised your review of “plan” to revision 2 \(you last reviewed revision 1, and asked for changes\)\. It needs your verdict again\./);
  await s.review('critic', 'approve');
  assert.deepEqual([s.asks(), s.need()], [{ critic: 2, perf: 2 }, null]);
  await s.review('perf', 'approve');
  assert.deepEqual([waitsOn(s.item()), s.need()?.kind], ['person', 'review']);
  await s.done();
});

test('3a.15 one that approved with a comment the change addressed is asked first too', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('perf', 'approve', [{ line: 5, text: 'A nit.' }]);
  await s.review('critic', 'request_changes', WHY);
  await s.done();
  await s.revise({ threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
  await s.settle();
  assert.deepEqual(s.asks(), { critic: 2, perf: 2 });
  await s.done();
});

test('3a.16, 3a.17 the text as it was, with every comment of a request handled: whoever asked is asked again, and not after one of two', async () => {
  const s = room({ required: ['critic', 'you'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.review('critic', 'comment', [{ line: 4, text: 'For how long?' }]);
  await s.done();
  await s.address((t) => t.id === 'critic-1');
  await s.settle();
  assert.deepEqual([s.asks().critic, waitsOn(s.item()), awaitsOf(s.item(), s.who('critic'))], [1, 'author', ['critic-2']]);
  const r = await s.address();
  assert.match(r.message, /critic is asked to re-review now\./);
  await s.settle();
  assert.equal(s.asks().critic, 2);
  await s.update({ title: 'b.md' });
  await s.settle();
  assert.equal(s.asks().critic, 2, 'and once for that turn');
  await s.done();
});

test('3a.17a a reply that leaves the comment open asks no one, and the author was told how to hand it back', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  const [told] = s.told('review');
  assert.match(
    formatMessage(told),
    /It’s rejected, and waits on you: critic asked for changes\. To hand it back, change the text, or answer each comment and set it to “resolved”/,
  );
  await s.update({
    threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, comments: [...t.comments, { author: '@author', text: 'Why not?' }] })),
  });
  await s.done();
  assert.equal(s.asks().critic, 1);
});

test('3a.18 “not yet” in an addressed comment waits for a word from the author there: a new title isn’t one', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.address();
  await s.settle();
  await s.review('critic', 'comment', [{ threadId: 'critic-1', text: 'Not yet.' }]);
  assert.equal(waitsOn(s.item()), 'author');
  await s.update({ title: 'b.md' });
  await s.settle();
  assert.equal(s.asks().critic, 2);
  await s.update({
    threads: s
      .item()
      .block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved', comments: [...t.comments, { author: '@author', text: 'Now?' }] })),
  });
  await s.settle();
  assert.equal(s.asks().critic, 3);
  await s.done();
});

test('3a.19 the person resolves a reviewer’s comment: nobody is woken, and the author’s next update passes the turn', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.done();
  const was = s.heard.length;
  await s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  await s.settle();
  assert.equal(s.heard.length, was);
  await s.update({ title: 'b.md' });
  await s.settle();
  assert.equal(s.asks().critic, 2);
  await s.done();
});

test('3a.19a once asked, a reviewer stays asked though the person resolves the comment that put it first', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('perf', 'approve', [{ line: 5, text: 'A nit.' }]);
  await s.review('critic', 'request_changes', WHY);
  await s.done();
  await s.revise({ threads: s.item().block.threads.map((/** @type {any} */ t) => (t.id.startsWith('perf') ? { ...t, status: 'resolved' } : t)) });
  await s.settle();
  await s.rt.act(s.t.id, s.item().id, '@status', {
    threadId: s.item().block.threads.find((/** @type {any} */ t) => t.id.startsWith('perf')).id,
    status: 'resolved',
  });
  await s.review('critic', 'request_changes', [{ line: 4, text: 'Still.' }]);
  assert.equal(s.item().asked[s.who('perf')], 'waits', 'nor does another’s request take the question back');
  assert.equal((await s.review('perf', 'approve')).ok, true);
  assert.equal(s.told('no_review').length, 0);
  await s.done();
});

test('3a.20 of two that objected, the one that was answered is asked, while the other waits on the author', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.review('perf', 'request_changes', [{ line: 4, text: 'For how long?' }]);
  await s.done();
  await s.address((t) => t.id.startsWith('critic'));
  await s.settle();
  assert.deepEqual([s.asks(), waitsOn(s.item())], [{ critic: 2, perf: 1 }, 'author']);
  await s.done();
});

test('3a.21 a review revised twice before a reviewer’s turn starts takes one turn, on the newest', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.revise();
  await s.revise();
  await s.settle();
  await s.review('critic', 'approve');
  assert.deepEqual([reviewState(s.item()), s.asks().critic], ['accepted', 1], 'what it was asked meanwhile starts no turn');
  await s.done();
});

test('3a.34 closed, then its content changes: it’s in review, and its reviewers are asked as at any change', async () => {
  const s = room({ required: ['critic', 'you'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.rt.act(s.t.id, s.item().id, 'dismiss', {});
  assert.deepEqual([waitsOn(s.item()), s.item().asked], [null, {}]);
  await s.done();
  await s.address();
  await s.settle();
  assert.equal(s.asks().critic, 1, 'closed, an update in place asks no one');
  await s.revise();
  await s.settle();
  assert.deepEqual([reviewState(s.item()), s.asks().critic], ['review', 2]);
  await s.done();
});

test('an agent the review doesn’t require is asked to re-review as before, and one it requires isn’t asked twice', async () => {
  const s = room({ required: ['perf'] });
  await s.settle();
  assert.equal((await s.tools('critic').review_block({ blockId: 'plan', comments: WHY })).ok, true);
  await s.review('perf', 'request_changes', [{ line: 4, text: 'For how long?' }]);
  await s.done();
  await s.revise({ threads: s.item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' })) });
  await s.settle();
  assert.deepEqual(s.asks(), { critic: 1, perf: 2 });
  const waiting = s.rt.delivery.waiting(s.se('perf').id).filter((/** @type {any} */ e) => e.source === 'rereview');
  assert.equal(waiting.length, 0);
  await s.done();
});
