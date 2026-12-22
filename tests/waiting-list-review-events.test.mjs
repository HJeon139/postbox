// What an author’s list of waiting messages says of a review event that isn’t a verdict (#2567): a required reviewer
// that left, or one that didn’t answer when asked, read as “a review of” the block, and authors told the person it had
// reviewed. Each says what it is, and a group of them on one block counts its reviews apart from the rest.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitingText } from '../server/waiting-list.mjs';
import { room, WHY } from './review-required-fixture.mjs';

const se = { id: 'se_author', threadId: 'th_main' };

/** An author with these review events waiting, in the conversation, on block “r1-3-note”. @param {{ from: string, action: string }[]} events */
function listOf(events) {
  const store = { pending: { item: () => undefined, thread: () => undefined } };
  const waiting = events.map(({ from, action }, i) => ({
    id: `en_${i}`,
    sessionId: se.id,
    threadId: se.threadId,
    source: 'review',
    itemId: 'it_note',
    from,
    message: { kind: 'event', event: { blockId: 'r1-3-note', revision: 1, action, from } },
  }));
  const rt = { store, delivery: { store, waiting: () => waiting } };
  return waitingText(rt, se).split('\n').slice(1);
}

test('#2567 a reviewer that left is listed as having left, not as a review', () => {
  assert.deepEqual(listOf([{ from: 'noble-badger', action: 'left' }]), [
    '- noble-badger, in the conversation: noble-badger, which “r1-3-note” required, left the conversation',
  ]);
});

test('#2567 a reviewer that didn’t answer is listed as not having reviewed', () => {
  assert.deepEqual(listOf([{ from: 'noble-badger', action: 'no_review' }]), [
    '- noble-badger, in the conversation: noble-badger didn’t review “r1-3-note” when asked',
  ]);
});

test('#2567 a review is still a review', () => {
  assert.deepEqual(listOf([{ from: 'critic', action: 'review' }]), ['- critic, in the conversation: a review of “r1-3-note”']);
  assert.deepEqual(
    listOf([
      { from: 'critic', action: 'review' },
      { from: 'critic', action: 'review' },
    ]),
    ['- critic, in the conversation: 2 reviews of “r1-3-note”, read together'],
  );
});

test('#2567 reviews and a reviewer that left, on one block, are counted apart', () => {
  const line = (/** @type {number} */ n) =>
    listOf([...Array.from({ length: n }, () => ({ from: 'critic', action: 'review' })), { from: 'noble-badger', action: 'left' }])[0];
  assert.equal(line(1), '- critic, in the conversation: 1 review of “r1-3-note”, and word that noble-badger left the conversation, read together');
  assert.equal(line(2), '- critic, in the conversation: 2 reviews of “r1-3-note”, and word that noble-badger left the conversation, read together');
});

test('#2567 events on one block with no review in them name the block once', () => {
  const [line] = listOf([
    { from: 'noble-badger', action: 'left' },
    { from: 'brisk-otter', action: 'no_review' },
  ]);
  assert.equal(
    line,
    '- noble-badger, in the conversation: on “r1-3-note”, word that noble-badger left the conversation, and word that brisk-otter didn’t review it when asked, read together',
  );
});

test('#2567 a reviewer that requested changes and then left isn’t listed as leaving before it reviewed', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  const text = waitingText(s.rt, s.se('author'));
  assert.match(text, /^- critic, in the conversation: critic, which “plan” required, left the conversation$/m);
  assert.doesNotMatch(text, /before review/);
  await s.done();
});
