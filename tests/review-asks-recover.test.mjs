// An ask to review through what interrupts it (#2221, designs/review-state.md, “An ask that comes to nothing”): a quota that
// comes back.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withQuota } from '../server/harness-failure.mjs';
import { stopTimers } from '../server/runtime-close.mjs';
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
  assert.match(s.address().message, /perf is out of quota/);
  s.rt.agentWake(s.se('author').id, 'perf', 'Is the build green?');
  await s.settle();
  assert.equal(s.asks().perf, 1, 'it waits');
  return s;
}

/** The ask, then the mention, each started with nobody pressing anything. @param {any} s */
async function bothStart(s, heard = s.heard, before = 2) {
  const given = () => began(heard, 'perf').slice(before);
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
  assert.equal(began(again.heard, 'perf')[0]?.event?.action, 'rereview');
  again.open.get('perf')?.();
  await s.settle();
  assert.match(JSON.stringify(began(again.heard, 'perf').slice(1)), /Is the build green/);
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
  s.address();
  s.rt.sessions.update(s.se('perf').id, { quota: { until: Date.now() - 1 } });
  s.rt.delivery.wake(s.se('perf').id);
  await s.settle();
  assert.equal(s.asks().perf, 1);
  await s.done();
});
