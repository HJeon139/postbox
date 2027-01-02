// #2216: the review and re-review cycle spends no turn for nothing (#1975), and nothing limits it: one turn takes
// every re-review that waits, one with nothing left to settle starts none, and a review that says nothing new is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { setup, sleep, V1 } from './review-rereview-fixture.mjs';

const ask = { blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] };
const reviewsHeard = (/** @type {any} */ s) => s.heard.filter((/** @type {any} */ h) => h.handle === 'author' && h.message.event?.action === 'review').length;
const until = async (/** @type {() => any} */ done) => {
  for (let i = 0; i < 400 && !done(); i++) await sleep(5);
};

test('#2216 an author that always addresses and a reviewer that always reopens go on for as long as they do', async () => {
  /** @type {any} */
  let s;
  let turns = 0;
  s = setup(async (handle, m) => {
    if (m.kind !== 'event' || ++turns > 40) return; // the agents’ own stop
    const mine = () => s.item().block.threads;
    if (handle === 'author') await s.update({ threads: mine().map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) });
    if (handle === 'critic') await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', reopen: ['critic-1'] });
  });
  arrange.setThread(s.rt, s.t.id, { hops: 1000 }); // a count from before the cap was removed stops nothing
  await s.rt.toolsFor(s.critic.id).review_block(ask);
  await until(() => turns > 40);
  await s.settle();
  assert.equal(turns, 41);
  assert.equal(s.rt.store.items(s.t.id).filter((/** @type {any} */ i) => i.variant === 'chain-stopped').length, 0);
});

/** critic busy with the person's message until release(), its thread critic-1 on line 3. */
async function busyCritic() {
  /** @type {(() => void) | null} */
  let release = null;
  let held = false;
  const s = setup(async (handle, m) => {
    if (handle !== 'critic' || m.kind === 'event' || held) return;
    held = true;
    await new Promise((r) => (release = () => r(undefined)));
  });
  await s.rt.toolsFor(s.critic.id).review_block(ask);
  await s.settle();
  s.rt.sendMessage(s.t.id, { text: '@critic look at the rest too' });
  await until(() => release);
  const address = () => s.update({ threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) });
  return { ...s, address, release: () => release?.() };
}
const waits = (/** @type {any} */ s) => s.rt.delivery.waiting(s.critic.id).filter((/** @type {any} */ e) => e.source === 'rereview').length;

test('#2216 one turn takes every re-review that waits, with the person’s message between them', async () => {
  const s = await busyCritic();
  await s.address();
  s.rt.sendMessage(s.t.id, { text: '@critic and this' });
  // Its line reworded, the thread asks again.
  await s.update({ content: V1.replace('We index first.', 'We index last.'), previous: V1 });
  assert.equal(waits(s), 2);
  s.release();
  await s.settle();
  await until(() => s.heard.some((/** @type {any} */ h) => JSON.stringify(h.message).includes('and this')));
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1, 'one re-review turn');
  assert.ok(
    s.heard.some((/** @type {any} */ h) => JSON.stringify(h.message).includes('and this')),
    'and the person’s message has its own',
  );
  assert.equal(s.rt.delivery.waiting(s.critic.id).length, 0);
});

for (const [how, settle] of /** @type {[string, (s: any) => void][]} */ ([
  ['the person resolved its last thread', (s) => s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' })],
  ['the reviewer settled it in the turn before', (s) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'approve' })],
  ['the person dismissed the review', (s) => s.rt.act(s.t.id, s.item().id, 'dismiss', {}, 1)],
]))
  test(`#2216 a re-review starts no turn once ${how}`, async () => {
    const s = await busyCritic();
    await s.address();
    assert.equal(waits(s), 1);
    await settle(s);
    s.release();
    await s.settle();
    await sleep(20);
    assert.equal(s.rereviews('critic').length, 0);
    assert.equal(waits(s), 0, 'and it doesn’t wait for good');
  });

test('#2216 a re-review of a new revision starts its turn though the person settled the reviewer’s threads', async () => {
  const s = await busyCritic();
  await s.update({ content: `${V1}\nMore.`, previous: V1, threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) });
  await s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  s.release();
  await until(() => s.rereviews('critic').length);
  assert.equal(s.rereviews('critic').length, 1);
  await s.settle();
});

test('#2216 a review that says nothing new is refused, and wakes no one; a first approval still wakes the author', async () => {
  const s = setup();
  const review = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  assert.match((await review({ verdict: 'comment' })).message, /“comment” needs a comment that says what’s open/, 'a bare comment says nothing');
  assert.match(
    (await review({ verdict: 'approve' })).message,
    /^Sent your review of @author’s plan \(revision 1\)\. @author hears it now/,
    'not “Added 0 comments”',
  );
  await s.settle();
  assert.equal(reviewsHeard(s), 1, 'decision 10: an approval wakes the author');
  const again = await review({ verdict: 'approve' });
  assert.equal(again.ok, false);
  assert.match(again.message, /^Nothing new to send/);
  assert.equal((await review({ comments: [{ line: 3, text: 'One thing.' }] })).ok, true);
  assert.equal((await review({ resolve: ['critic-1'] })).ok, true);
  assert.equal((await review({ resolve: ['critic-1'] })).ok, false, 'resolved already');
  await s.settle();
  assert.equal(s.item().reviews.length, 2, 'the approval, and its newest comment; a refused one isn’t recorded');
  // A new revision is something to say the same verdict about.
  await s.update({ content: `${V1}\nMore.`, previous: V1 });
  assert.equal((await review({ verdict: 'approve' })).ok, true);
  await s.settle();
});

test('#2216 a reviewer that reopened the thread itself isn’t woken to re-review it', async () => {
  const s = await busyCritic();
  await s.address();
  const mine = { blockId: 'plan', reopen: ['critic-1'], comments: [{ threadId: 'critic-1', text: 'Not done.' }] };
  assert.equal((await s.rt.toolsFor(s.critic.id).review_block(mine)).ok, true);
  s.release();
  await s.settle();
  await sleep(20);
  assert.equal(s.rereviews('critic').length, 0);
  assert.equal(waits(s), 0);
});

test('#2216 a Stop before an agent heard a review, or a re-review, tells who sent it, and it can be sent again', async () => {
  const s = await busyCritic();
  await s.address();
  s.rt.stop(s.critic.id, { by: 'you' });
  s.release();
  await s.settle();
  assert.match(JSON.stringify(s.rt.s.sessions[s.author.id].context ?? []), /@critic was stopped before it was asked to re-review plan/);
  await s.address();
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1);

  const r = setup(async (handle, m) => {
    if (handle === 'author' && m.kind !== 'event') await sleep(30);
  });
  r.rt.sendMessage(r.t.id, { text: '@author go' });
  await until(() => r.heard.length);
  assert.equal((await r.rt.toolsFor(r.critic.id).review_block({ blockId: 'plan', verdict: 'approve' })).ok, true);
  r.rt.stop(r.author.id, { by: 'you' });
  await r.settle();
  assert.match(JSON.stringify(r.rt.s.sessions[r.critic.id].context ?? []), /@author was stopped before it heard your review of plan/);
  assert.equal((await r.rt.toolsFor(r.critic.id).review_block({ blockId: 'plan', verdict: 'approve' })).ok, true, 'not refused as nothing new');
  await until(() => reviewsHeard(r));
  assert.equal(reviewsHeard(r), 1);
  await r.settle();
});
