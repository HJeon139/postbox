// #2216: the review and re-review cycle spends no turn for nothing (#1975): one turn takes
// every re-review that waits, one with nothing left to settle starts none, and a review that says nothing new is refused.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setup, sleep, V1 } from './review-rereview-fixture.mjs';

const ask = { blockId: 'plan', verdict: 'request_changes', comments: [{ line: 3, text: 'Why first?' }] };
const reviewsHeard = (/** @type {any} */ s) => s.heard.filter((/** @type {any} */ h) => h.handle === 'author' && h.message.event?.action === 'review').length;
const until = async (/** @type {() => any} */ done) => {
  for (let i = 0; i < 400 && !done(); i++) await sleep(5);
};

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
  s.rt.toolsFor(s.critic.id).review_block(ask);
  await s.settle();
  s.rt.sendMessage(s.t.id, { text: '@critic look at the rest too' });
  await until(() => release);
  const address = () => s.update({ threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) });
  return { ...s, address, release: () => release?.() };
}
const waits = (/** @type {any} */ s) => s.rt.delivery.waiting(s.critic.id).filter((/** @type {any} */ e) => e.source === 'rereview').length;

test('#2216 one turn takes every re-review that waits, with the person’s message between them', async () => {
  const s = await busyCritic();
  s.address();
  s.rt.sendMessage(s.t.id, { text: '@critic and this' });
  s.update({ content: `${V1}\nMore.`, previous: V1, threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'open' })) });
  s.address();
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
    s.address();
    assert.equal(waits(s), 1);
    settle(s);
    s.release();
    await s.settle();
    await sleep(20);
    assert.equal(s.rereviews('critic').length, 0);
    assert.equal(waits(s), 0, 'and it doesn’t wait for good');
  });

test('#2216 a re-review of a new revision starts its turn though the person settled the reviewer’s threads', async () => {
  const s = await busyCritic();
  s.update({ content: `${V1}\nMore.`, previous: V1, threads: s.item().block.threads.map((/** @type {any} */ th) => ({ ...th, status: 'resolved' })) });
  s.rt.act(s.t.id, s.item().id, '@status', { threadId: 'critic-1', status: 'resolved' });
  s.release();
  await until(() => s.rereviews('critic').length);
  assert.equal(s.rereviews('critic').length, 1);
  await s.settle();
});

test('#2216 a review that says nothing new is refused, and wakes no one; a first approval still wakes the author', async () => {
  const s = setup();
  const review = (/** @type {any} */ args) => s.rt.toolsFor(s.critic.id).review_block({ blockId: 'plan', ...args });
  assert.match(review({ verdict: 'comment' }).message, /^Nothing new to send/, 'a bare comment says nothing');
  assert.equal(review({ verdict: 'approve' }).ok, true);
  await s.settle();
  assert.equal(reviewsHeard(s), 1, 'decision 10: an approval wakes the author');
  const again = review({ verdict: 'approve' });
  assert.equal(again.ok, false);
  assert.match(again.message, /^Nothing new to send/);
  assert.equal(review({ comments: [{ line: 3, text: 'One thing.' }] }).ok, true);
  assert.equal(review({ resolve: ['critic-1'] }).ok, true);
  assert.equal(review({ resolve: ['critic-1'] }).ok, false, 'resolved already');
  await s.settle();
  assert.equal(s.item().reviews.length, 3, 'a refused one isn’t recorded');
  // A new revision is something to say the same verdict about.
  s.update({ content: `${V1}\nMore.`, previous: V1 });
  assert.equal(review({ verdict: 'approve' }).ok, true);
  await s.settle();
});
