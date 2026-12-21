// A required reviewer that leaves with its request for changes standing (#2554, designs/review-state.md, row 3a.27a): the
// request outlives it, and the review stays with its author until the content changes or the author answers it in place.
// With nobody left on the list it stays with its author after that too, never the person (#2545, row 3a.28).
// A reviewer that leaves with no verdict still lets the others’ approvals accept the review (row 3a.27).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { standsText } from '../server/review-stands.mjs';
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

test('3a.27a its only reviewer removed with its request standing: the author has it, before and after it revises', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await s.done();
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.deepEqual([where(s), s.rang, s.need()], [['rejected', 'author'], [], null]);
  await s.revise();
  await s.settle();
  assert.deepEqual([names(s), where(s), s.rang, s.need()], [['critic'], ['review', 'author'], [], null]);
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

/** A room where critic asked for changes and was then removed. @param {string[]} required @param {(s: any) => any} [before]  what else happens first */
async function criticLeft(required, before = () => {}) {
  const s = room({ required });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await before(s);
  await remove(s, 'critic');
  return s;
}

/** Removes an agent, with every turn ended, so what its leaving tells starts a turn. @param {any} s @param {string} handle */
async function remove(s, handle) {
  await s.done();
  s.rt.deleteSession(s.se(handle).id);
  await s.settle();
}

const approved = (/** @type {any} */ s) => s.review('perf', 'approve');

test('3a.27a both gone, one having asked for changes and the other approved: answered in place, that approval accepts it', async () => {
  const s = await criticLeft(['critic', 'perf'], approved);
  await remove(s, 'perf');
  assert.deepEqual([names(s), where(s), s.told('left').length], [['critic', 'perf'], ['rejected', 'author'], 0]);
  await s.address();
  await s.settle();
  assert.deepEqual([names(s), where(s), s.rang, s.need()], [['perf'], ['accepted', null], [], null]);
  await s.done();
});

test('3a.27a both gone, one having asked for changes and the other approved: revised, it waits on its author, not the person', async () => {
  const s = await criticLeft(['critic', 'perf'], approved);
  await remove(s, 'perf');
  const r = await s.revise();
  await s.settle();
  assert.deepEqual([where(s), s.rang, s.need()], [['review', 'author'], [], null]);
  assert.match(r.message, /critic and perf left the conversation before approving this revision/);
  await s.done();
});

test('3a.27a while someone required is still here, its author is told to answer the request, not to name another reviewer', async () => {
  for (const required of [
    ['critic', 'perf'],
    ['critic', 'you'],
  ]) {
    const s = await criticLeft(required);
    const says = standsText(s.store, s.item(), 'author');
    assert.match(says, /^It’s rejected, and waits on you: critic asked for changes\..* To hand it back, change the text, or answer each comment/);
    assert.doesNotMatch(says, /left the conversation|naming another reviewer/);
    await s.done();
  }
});

test('3a.35 closed while rejected, it still ended rejected once the reviewer that asked for changes is removed', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.review('critic', 'request_changes', WHY);
  await approved(s);
  s.rt.act(s.t.id, s.item().id, 'dismiss', {}, 1);
  await remove(s, 'critic');
  assert.deepEqual([where(s), s.rang, s.told('left').length], [['rejected', null], [], 0]);
  await s.done();
});

test('3a.27a on a list with the person, they’re asked once the request of the agent that left is answered, not before', async () => {
  const s = await criticLeft(['critic', 'you']);
  assert.deepEqual([where(s), s.rang, s.need()], [['rejected', 'author'], [], null]);
  await s.address();
  await s.settle();
  assert.deepEqual([names(s), where(s), s.need()?.kind], [['you'], ['review', 'person'], 'review']);
  await s.done();
});

for (const answer of /** @type {const} */ (['address', 'revise']))
  test(`3a.28 the last reviewer leaves after the request of one gone before was answered (${answer}): its author is told`, async () => {
    const s = await criticLeft(['critic', 'perf']);
    await s[answer]();
    await s.settle();
    assert.deepEqual([names(s), where(s)], [['perf'], ['review', 'agents']]);
    await remove(s, 'perf');
    assert.deepEqual([names(s), where(s), s.rang, s.need()], [['perf'], ['review', 'author'], [], null]);
    assert.equal(s.told('left').length, 1);
    await s.done();
  });

test('3a.30 the author leaves after a reviewer that asked for changes, with another still here: nobody hears it can’t be reviewed', async () => {
  const s = await criticLeft(['critic', 'perf']);
  await remove(s, 'author');
  const lines = s.store.pending.items(s.t.id).filter((/** @type {any} */ i) => i.kind === 'system' && /nobody will review it/.test(i.text ?? ''));
  assert.deepEqual([waitsOn(s.item()), lines.length, s.rang], [null, 0, []]);
  await s.done();
});

test('3a.28 the last reviewer leaves with its ask unread, beside one that left with its request open: its author is told once', async () => {
  const s = room({ required: ['critic', 'perf'] });
  await s.settle();
  await s.done();
  s.rt.sendMessage(s.t.id, { text: '@critic Look at the log too.' }); // busy, so the ask of the next revision waits
  await s.settle();
  await s.revise();
  await s.settle();
  await s.review('perf', 'request_changes', WHY);
  s.rt.deleteSession(s.se('perf').id); // not remove(), which ends critic’s turn too, so it would read its ask
  await s.settle();
  await s.end('author');
  const heard = [];
  const tell = s.rt.sessions.tell.bind(s.rt.sessions);
  s.rt.sessions.tell = (/** @type {string} */ id, /** @type {string} */ text) => {
    heard.push(text);
    return tell(id, text);
  };
  assert.deepEqual(
    s.rt.delivery.waiting(s.se('critic').id).map((/** @type {any} */ e) => e.source),
    ['rereview'],
  );
  s.rt.deleteSession(s.se('critic').id);
  await s.settle();
  assert.equal(s.told('left').length, 1, 'to name another reviewer');
  assert.deepEqual(
    heard.filter((x) => /send it again/.test(x)),
    [],
    'and not to send it again to one that’s gone',
  );
  await s.done();
});
