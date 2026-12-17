// An ask to review through what interrupts it (#2221, designs/review-state.md, “An ask that comes to nothing”): a quota that
// comes back, Send now, a word given since; and what checkAsks reads.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withQuota, withTransient } from '../server/harness-failure.mjs';
import { checkAsks } from '../server/review-turns.mjs';
import { stopTimers } from '../server/runtime-close.mjs';
import { Store } from '../server/store.mjs';
import { reviewState } from '../shared/review-states.mjs';
import { heldTurns, room, WHY } from './review-required-fixture.mjs';

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const outOfQuota = (/** @type {number | null} */ until) => withQuota(new Error('You’ve hit your usage limit.'), { until: /** @type {any} */ (until) });
const began = (/** @type {any[]} */ heard, /** @type {string} */ handle) => heard.filter((h) => h.handle === handle).map((h) => h.message);

/** @perf out of quota on a turn of the person’s, with an ask to review and a mention waiting behind it. @param {number | null} until */
async function waitingForQuota(until) {
  const s = room({ required: ['perf'] });
  await s.settle();
  await s.review('perf', 'request_changes', WHY);
  s.rt.sendMessage(s.t.id, { text: '@perf go on' });
  await s.settle();
  await s.end('perf', outOfQuota(until));
  assert.match((await s.address()).message, /perf is out of quota/);
  s.rt.agentWake(s.se('author').id, 'perf', 'Is the build green?');
  await s.settle();
  assert.equal(s.asks().perf, 1, 'it waits');
  return s;
}

/** What the quota cut off (#2344), the ask, then the mention, each started with nobody pressing anything. @param {any} s */
async function bothStart(s, heard = s.heard, before = 2) {
  const given = () => began(heard, 'perf').slice(before + 1);
  assert.match(JSON.stringify(began(heard, 'perf')[before]), /@perf go on/, 'the turn it cut off goes first');
  await s.end('perf');
  assert.equal(given()[0]?.event?.action, 'rereview', 'the ask starts');
  await s.end('perf');
  assert.match(JSON.stringify(given().slice(1)), /Is the build green/, 'and so does what waited behind it');
  await s.end('perf');
  assert.deepEqual([s.se('perf').needs, s.rang], [null, []], 'its old failure rings nobody');
}

test('3a.24a at the reset, an agent that ran out of quota takes the ask that waited, and an agent’s mention behind it', async () => {
  const until = Date.now() + 500;
  const s = await waitingForQuota(until);
  await sleep(until - Date.now() + 40);
  await s.settle();
  assert.equal(s.se('perf').needs, null);
  await bothStart(s);
  await s.done();
});

test('3a.24a a turn on the same quota that ends well starts what waited too, when no reset was given', async () => {
  const s = await waitingForQuota(null);
  s.rt.sendMessage(s.t.id, { text: '@critic hello' });
  await s.settle();
  await s.end('critic');
  await bothStart(s);
  await s.done();
});

test('3a.24a started again after the reset has passed, Postbox starts what waited', async () => {
  const until = Date.now() + 500;
  const s = await waitingForQuota(until);
  stopTimers(s.rt);
  await sleep(until - Date.now() + 20);
  const again = heldTurns(s.store);
  again.rt.drainAll();
  await s.settle();
  assert.match(JSON.stringify(began(again.heard, 'perf')[0]), /@perf go on/);
  again.open.get('perf')?.();
  await s.settle();
  assert.equal(began(again.heard, 'perf')[1]?.event?.action, 'rereview');
  again.open.get('perf')?.();
  await s.settle();
  assert.match(JSON.stringify(began(again.heard, 'perf').slice(2)), /Is the build green/);
  for (const end of again.open.values()) end();
  await s.settle();
});

test('a failure that needs the person still holds the ask once a quota its agent was marked with is back', async () => {
  const s = room({ required: ['perf'] });
  await s.settle();
  await s.review('perf', 'request_changes', WHY);
  s.rt.sendMessage(s.t.id, { text: '@perf go on' });
  await s.settle();
  await s.end('perf', new Error('It broke.'));
  await s.address();
  await s.rt.sessions.update(s.se('perf').id, { quota: { until: Date.now() - 1 } });
  s.rt.delivery.wake(s.se('perf').id);
  await s.settle();
  assert.equal(s.asks().perf, 1);
  await s.done();
});

test('3a.25 Send now to a reviewer at work isn’t the person’s Stop: its author is woken', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  s.rt.sendMessage(s.t.id, { text: '@critic look at the tests first', sendNow: true });
  await s.settle();
  assert.equal(s.item().asked[s.who('critic')], 'unanswered');
  assert.equal(s.told('no_review').length, 1);
  assert.deepEqual(s.se('author').context ?? [], []);
  await s.done();
});

test('3a.23 what’s no longer true wakes no author: the reviewer approved since, or the author withdrew the review', async () => {
  for (const since of ['approved', 'withdrawn']) {
    const s = room({ required: ['critic'] });
    await s.settle();
    s.rt.sendMessage(s.t.id, { text: '@author hello' });
    await s.settle();
    await s.end('critic');
    assert.equal(s.rt.delivery.waiting(s.se('author').id).length, 1, 'it waits behind the author’s turn');
    if (since === 'approved') {
      s.rt.sendMessage(s.t.id, { text: '@critic go on' });
      await s.settle();
      await s.review('critic', 'approve');
      assert.equal(reviewState(s.item()), 'accepted');
    } else await s.tools('author').update_block({ block: { id: 'plan', withdraw: 'Not needed.' } });
    await s.done();
    assert.equal(s.told('no_review').length, 0, since);
    assert.equal(s.told('review').length, since === 'approved' ? 1 : 0, since);
  }
});

test('3a.23 that an earlier revision went unreviewed wakes no author, though the newer one went unreviewed too', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  s.rt.sendMessage(s.t.id, { text: '@author hello' });
  await s.settle();
  await s.end('critic');
  await s.revise();
  await s.settle();
  await s.end('critic');
  assert.equal(s.item().asked[s.who('critic')], 'unanswered');
  await s.done();
  assert.deepEqual(
    s.told('no_review').map((m) => m.event.revision),
    [2],
  );
});

test('out of tries, its provider’s failure told the author already: it isn’t told the same again', async () => {
  const s = room({ required: ['critic'], config: { transientRetryMs: [] } });
  await s.settle();
  await s.end('critic', withTransient(new Error('Overloaded.'), 529));
  await s.done();
  assert.equal(s.item().asked[s.who('critic')], 'unanswered');
  assert.equal(began(s.heard, 'author').length, 1, JSON.stringify(began(s.heard, 'author')));
  assert.equal(s.told('no_review').length, 0);
});

test('the author is removed while a reviewer reads: the review is left as it was, owing no one a word', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  s.rt.deleteSession(s.se('author').id);
  await s.end('critic');
  assert.equal(s.item().asked[s.who('critic')], 'waits');
  await s.done();
});

test('the end of a turn reads only the asks still open, however many the agent was ever sent', async () => {
  const s = room({ required: ['critic'] });
  await s.settle();
  await s.review('critic', 'comment', WHY);
  await s.done();
  for (let i = 0; i < 40; i++) {
    await s.address();
    await s.settle();
    await s.review('critic', 'comment', [{ threadId: 'critic-1', text: `Not yet ${i}.` }], { reopen: ['critic-1'] });
    await s.done();
  }
  assert.ok(s.asks().critic > 30, `it was asked ${s.asks().critic} times`);
  const reads = /** @type {string[]} */ ([]);
  const { pending } = s.store;
  const counted = new Proxy(pending, {
    get: (of, /** @type {keyof typeof pending} */ name) => {
      reads.push(String(name));
      return of[name];
    },
  });
  Object.defineProperty(s.store, 'pending', { value: counted, configurable: true });
  checkAsks(s.rt, s.se('critic').id);
  assert.deepEqual(
    reads.filter((n) => n === 'inbox' || n === 'items' || n === 'item' || n === 'inboxEntry'),
    [],
  );
});

test('a review asked before Postbox started again is still found, from the inbox', async () => {
  const store = new Store(null);
  const s = room({ required: ['critic'], store });
  await s.settle();
  const entry = s.rt.delivery.inbox(s.se('critic').id).find((/** @type {any} */ e) => e.source === 'rereview');
  stopTimers(s.rt);
  const again = heldTurns(store);
  again.rt.delivery.deliveredNow([entry]);
  checkAsks(again.rt, s.se('critic').id);
  assert.equal(s.item().asked[s.who('critic')], 'unanswered');
});
