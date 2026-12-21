// A required reviewer that leaves with its request for changes standing (#2554, designs/review-state.md, row 3a.27a): the
// request outlives it, and the review stays with its author until the content changes or the author answers it in place.
// A reviewer that leaves with no verdict still lets the others’ approvals accept the review (row 3a.27).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requiredOf, reviewState, waitsOn } from '../shared/review-states.mjs';
import { room, WHY } from './review-required-fixture.mjs';

const names = (/** @type {any} */ s) => requiredOf(s.item()).map((r) => r.handle ?? r.who);
const where = (/** @type {any} */ s) => [reviewState(s.item()), waitsOn(s.item())];

/** critic asks for changes, perf approves, and critic is removed. */
async function leftAsking() {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.review('perf', 'approve');
  await s.done();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  return s;
}

test('3a.27a its reviewer removed after another approved, a request for changes still stands, with its author', async () => {
  const s = await leftAsking();
  assert.deepEqual(where(s), ['rejected', 'author']);
  assert.deepEqual([s.rang, s.need(), s.told('left').length], [[], null, 0]);

  // Changed, the request is answered: critic isn’t asked or waited on, and perf’s approval is of the new text.
  await s.revise();
  await s.settle();
  assert.deepEqual([names(s), where(s)], [['perf'], ['review', 'agents']]);
  await s.review('perf', 'approve');
  assert.deepEqual([where(s)[0], s.rang], ['accepted', []]);
  await s.done();
});

test('3a.27a answered in place, the request of a reviewer that left is done, and the approvals left accept the review', async () => {
  const s = await leftAsking();
  await s.address();
  await s.settle();
  assert.deepEqual([names(s), where(s)[0], s.rang], [['perf'], 'accepted', []]);
  await s.done();
});

test('3a.27a its only reviewer removed with its request standing: the author has it first, then the person', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.done();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([where(s), s.rang, s.need()], [['rejected', 'author'], [], null]);
  await s.revise();
  await s.settle();
  assert.deepEqual([names(s), where(s), s.need()?.kind], [['you'], ['review', 'person'], 'review']);
  await s.done();
});

test('3a.27 a reviewer removed with only a comment, while another approved: the approval accepts the review', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('critic', 'comment', WHY);
  await s.review('perf', 'approve');
  await s.done();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([names(s), reviewState(s.item())], [['perf'], 'accepted']);
  assert.equal(s.told('left').length, 1, 'and its author is woken to hear so');
  await s.done();
});

for (const [how, answer] of /** @type {const} */ ([
  ['answered in place', async (/** @type {any} */ s) => s.address()],
  [
    'revised and approved again',
    async (/** @type {any} */ s) => {
      await s.revise();
      await s.settle();
      await s.review('perf', 'approve');
    },
  ],
])) {
  test(`3a.27a ${how}, then its last approver removed: the review stays accepted and nobody is rung`, async () => {
    const s = await leftAsking();
    await answer(s);
    await s.settle();
    await s.done();
    assert.equal(reviewState(s.item()), 'accepted');
    s.rt.deleteSession(s.se('perf').id);
    await s.settle();
    assert.deepEqual([where(s), s.rang, s.need()], [['accepted', null], [], null]);
    await s.done();
  });
}
