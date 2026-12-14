// #2216: the review and re-review cycle stops at the chain's cap and spends no turn for nothing (#1975): one turn takes
// every re-review that waits, one with nothing left to settle starts none, and a review that says nothing new is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOP_LIMIT } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { setup, sleep, V1 } from './review-rereview-fixture.mjs';

const ask = { blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] };
const reviewsHeard = (/** @type {any} */ s) => s.heard.filter((/** @type {any} */ h) => h.handle === 'author' && h.message.event?.action === 'review').length;
const until = async (/** @type {() => any} */ done) => {
  for (let i = 0; i < 400 && !done(); i++) await sleep(5);
};

test('#2216 an author that always addresses and a reviewer that always reopens stop at HOP_LIMIT, until the person writes', async () => {
  /** @type {any} */
  let s;
  let turns = 0;
  s = setup(async (handle, m) => {
    if (m.kind !== 'event' || ++turns > 60) return; // the test’s own stop, far past the cap’s
    const mine = () => s.item().block.threads;
    if (handle === 'author') await s.update({ threads: mine().map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) });
    if (handle === 'critic') await s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', verdict: 'request_changes', reopen: ['critic-1'] });
  });
  arrange.setThread(s.rt, s.t.id, { hops: HOP_LIMIT - 5 });
  await s.rt.toolsFor(s.critic.id).review_block(ask);
  await s.settle();
  const stopped = () => s.rt.store.items(s.t.id).filter((/** @type {any} */ i) => i.variant === 'chain-stopped').length;
  assert.equal(turns, 5, 'the five wakes left, reviews and re-reviews alike');
  assert.equal(stopped(), 1, 'the room says so once');
  // Whoever’s wake didn’t go is told: the author, whose re-review it was, at its next turn.
  assert.match(
    JSON.stringify(s.rt.s.sessions[s.author.id].context ?? []),
    /@critic wasn’t asked to re-review plan: agents in this conversation woke each other/,
  );
  // The person’s message starts the count again.
  turns = 61;
  s.rt.sendMessage(s.t.id, { text: '@author go on' });
  assert.equal(s.rt.store.pending.thread(s.t.id).hops, 0);
  await s.settle();
});

test('#2216 at the cap a review stays on the block, and its reviewer is told its author wasn’t woken', async () => {
  const s = setup();
  arrange.setThread(s.rt, s.t.id, { hops: HOP_LIMIT });
  const r = await s.rt.toolsFor(s.critic.id).review_block(ask);
  assert.equal(r.ok, true);
  assert.match(r.message, /author wasn’t woken for them: agents in this conversation woke each other/);
  assert.equal(s.thread('critic-1').status, 'open');
  await s.settle();
  assert.equal(reviewsHeard(s), 0);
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

test('#2216 a re-review still waiting keeps the chain’s count, as a waiting mention does', async () => {
  const s = setup(async (handle, m) => {
    if (handle === 'author' && m.kind === 'event')
      await s.update({ threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) });
  });
  await s.rt.toolsFor(s.critic.id).review_block(ask);
  // Failed, the reviewer waits for the person, so its re-review waits when the author’s turn, the last, ends.
  await s.rt.sessions.update(s.critic.id, { state: 'failed', needs: { kind: 'failed' } });
  await s.settle();
  assert.equal(waits(s), 1);
  assert.equal(s.rt.store.pending.thread(s.t.id).hops, 2, 'the review and the re-review');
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

test('#2216 what the cap stopped can be asked again after the person’s message: the same verdict, and the same resolve', async () => {
  const s = setup();
  const critic = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', revision: s.item().revision, ...args });
  await critic(ask);
  await s.settle();
  const before = reviewsHeard(s);
  arrange.setThread(s.rt, s.t.id, { hops: HOP_LIMIT });
  assert.match((await critic({ verdict: 'approve' })).message, /wasn’t woken for them/);
  s.rt.sendMessage(s.t.id, { text: '@critic go on' });
  await s.settle();
  assert.equal((await critic({ verdict: 'approve' })).ok, true, 'its author hasn’t heard it');
  await s.settle();
  assert.equal(reviewsHeard(s), before + 1);
  assert.equal((await critic({ verdict: 'approve' })).ok, false, 'and now it has');

  arrange.setThread(s.rt, s.t.id, { hops: HOP_LIMIT });
  const resolved = () => s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' }));
  await s.update({ threads: resolved() });
  await s.settle();
  assert.equal(s.rereviews('critic').length, 0);
  s.rt.sendMessage(s.t.id, { text: '@author go on' });
  await s.settle();
  const again = await s.update({ threads: resolved() });
  assert.match(again.message, /critic is asked to re-review now/);
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1);
  await s.update({ threads: resolved() });
  await s.settle();
  assert.equal(s.rereviews('critic').length, 1, 'once');
});

test('#2216 a review that waits keeps the chain’s count, as a waiting mention does', async () => {
  const s = setup();
  await s.rt.sessions.update(s.author.id, { state: 'failed', needs: { kind: 'failed' } });
  await s.rt.toolsFor(s.critic.id).review_block(ask);
  s.rt.sendMessage(s.t.id, { text: '@perf hello' });
  arrange.setThread(s.rt, s.t.id, { hops: 1 });
  await s.settle();
  assert.equal(s.rt.store.pending.thread(s.t.id).hops, 1);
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
