// A checks wake that carried a reviewer’s news and failed (#2643, #2646, #2711): no later turn was given that review,
// so the failure stays the agent’s need after its next good wake of its own, as a failed teammate’s message does. Only a
// wake that carried no one’s news ends there (server/worked-past.mjs, ownWake): its checks ending, or Postbox’s word
// that it couldn’t read them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pollChecks } from '../server/checks-wake.mjs';
import { stoppedBy } from '../server/entry-starts.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { fireScheduledWake, rearmWakes } from '../server/scheduled-wakes.mjs';
import { agentState } from '../shared/agent-state.mjs';
import { boom, fine, wake } from './failed-wake-fixture.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';

const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
const failedReply = (/** @type {any} */ f) => f.store.items(f.t.id).find((/** @type {any} */ x) => x.kind === 'agent' && x.status === 'failed');
const green = () => [{ name: 'build', bucket: 'pass', completedAt: iso(Date.now() - 3600_000) }];
const ended = () => [{ name: 'build', bucket: 'pass', completedAt: iso(Date.now() + 1000) }];
const review = () => [{ kind: 'review', at: iso(Date.now() + 1000), by: 'gem', state: 'CHANGES_REQUESTED' }];
const outage = async () => {
  throw new Error('HTTP 502: Bad Gateway');
};

/**
 * @alpha’s checks wake on acme/web#12 fires on what `read` gives, with its turn scripted by `step`, settled unless
 * `wait` is false. @param {any} f @param {(c: any) => Promise<void>} step @param {() => Promise<any>} read
 */
async function checksWake(f, step, read, { wait = true } = {}) {
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, () => true);
  const sc = Object.values(f.store.state.schedules).at(-1);
  clearTimeout(f.rt.timers.get(sc.id));
  f.adapter.next.push(step);
  // Three reads gh can’t answer in a row fire it saying so (checks-wake.mjs, READ_TRIES).
  for (let i = 0; i < 3 && !f.store.state.schedules[sc.id].running; i++) await pollChecks(f.rt, sc.id, fireScheduledWake, read);
  if (wait) await settle(f.rt);
  return sc;
}

/** @alpha’s checks wake fires on gem’s review and its turn fails, then its own plain wake goes well. */
async function reviewWakeFailedThenWoke() {
  const f = setup();
  await checksWake(f, boom, async () => ({ checks: green(), news: review() }));
  const asked = f.adapter.calls.at(-1);
  assert.ok(
    asked.parts.some((/** @type {any} */ p) => /“gem” reviewed it \(changes requested\)/.test(p.note ?? '')),
    'the wake carried the review',
  );
  assert.equal(f.store.state.sessions[f.alpha.id].state, 'failed', 'and its turn failed');
  await wake(f, fine);
  return f;
}

/** What @alpha’s state reads as once it has worked again: its state, its need’s kind, item and workedSince. */
const owedShape = (/** @type {any} */ f) => {
  const se = f.store.state.sessions[f.alpha.id];
  return [se.state, agentState(se).state, se.needs?.kind, se.needs?.itemId === failedReply(f)?.id, se.needs?.workedSince, stoppedBy(se)];
};

test('a checks wake that carried a review and failed stays the need after the agent’s next good wake', async () => {
  const f = await reviewWakeFailedThenWoke();
  const failed = failedReply(f);
  const se = f.store.state.sessions[f.alpha.id];
  assert.equal(se.needs?.itemId, failed.id, `the review no later turn was given still waits, not ${se.state} with needs ${JSON.stringify(se.needs)}`);
  assert.equal(failed.ownWake, undefined, 'its failed reply isn’t marked as the agent’s own wake');
});

test('…and it reads as a failed teammate’s message does: waiting on the person, taking its teammates’ messages', async () => {
  const f = await reviewWakeFailedThenWoke();
  const mate = setup();
  mate.adapter.next.push(async (c) => c.text('@alpha please check the numbers.'));
  mate.adapter.next.push(boom);
  mate.rt.sendMessage(mate.t.id, { text: '@beta ask alpha' });
  await settle(mate.rt);
  await settle(mate.rt);
  await wake(mate, fine);
  assert.deepEqual(owedShape(mate), ['needs', 'you', 'failed', true, true, null], 'a failed teammate’s message, as on main');
  assert.deepEqual(owedShape(f), owedShape(mate));
});

test('…and Retry gives the agent the review again', async () => {
  const f = await reviewWakeFailedThenWoke();
  f.adapter.next.push(fine);
  await f.rt.retry(f.t.id, failedReply(f).id);
  await settle(f.rt);
  assert.match(String(f.adapter.calls.at(-1).message?.note), /“gem” reviewed it \(changes requested\)/);
  assert.deepEqual([f.store.state.sessions[f.alpha.id].state, f.store.state.sessions[f.alpha.id].needs], ['idle', null], 'and its good end ends the need');
});

test('…and the mark that it carried the review survives a restart in the middle of its turn', async () => {
  const f = setup();
  const h = held();
  const sc = await checksWake(f, h.step, async () => ({ checks: green(), news: review() }), { wait: false });
  await sleep(5);
  assert.equal(f.store.state.schedules[sc.id].news, true, 'the stored schedule says it holds GitHub’s news');
  f.rt.stop(f.alpha.id, { by: 'shutdown' });
  h.release();
  await settle(f.rt);
  rearmWakes(f.rt); // as at the next start: the schedule was saved running
  clearTimeout(f.rt.timers.get(sc.id));
  f.adapter.next.push(boom);
  fireScheduledWake(f.rt, sc.id);
  await settle(f.rt);
  assert.equal(f.adapter.calls.at(-1).message?.news, true, 'the wake sent again still says so');
  const failed = f.store.items(f.t.id).findLast((/** @type {any} */ x) => x.kind === 'agent' && x.status === 'failed');
  assert.equal(failed.ownWake, undefined);
  await wake(f, fine);
  assert.equal(f.store.state.sessions[f.alpha.id].needs?.itemId, failed.id);
});

test('a failed checks wake that only said its checks ended is the agent’s own, and ends at its next good wake', async () => {
  const f = setup();
  const sc = await checksWake(f, boom, async () => ({ checks: ended(), news: [] }));
  assert.match(String(f.adapter.calls.at(-1).message?.note), /checks ended: all 1 passed/);
  assert.equal(f.store.state.schedules[sc.id], undefined, 'its schedule is settled');
  assert.equal(failedReply(f).ownWake, true);
  await wake(f, fine);
  const se = f.store.state.sessions[f.alpha.id];
  assert.deepEqual([se.state, se.needs], ['idle', null]);
});

test('a failed checks wake that fired on Postbox’s word that it couldn’t read them is the agent’s own too', async () => {
  const f = setup();
  await checksWake(f, boom, outage);
  assert.match(String(f.adapter.calls.at(-1).message?.note), /Postbox couldn’t read acme\/web#12’s checks/);
  assert.equal(f.adapter.calls.at(-1).message?.news, undefined, 'no one’s news');
  assert.equal(failedReply(f).ownWake, true);
  await wake(f, fine);
  const se = f.store.state.sessions[f.alpha.id];
  assert.deepEqual([se.state, se.needs], ['idle', null]);
});

test('the nearest ordinary cases: a failed plain wake ends at the next good one; a failed reply to the person stays theirs', async () => {
  const own = setup();
  await wake(own, boom);
  await wake(own, fine);
  const ownSe = own.store.state.sessions[own.alpha.id];
  assert.deepEqual([ownSe.state, ownSe.needs], ['idle', null], 'a plain wake carried no one’s message');
  assert.equal(failedReply(own).ownWake, true);

  const person = setup();
  person.adapter.next.push(boom);
  person.rt.sendMessage(person.t.id, { text: '@alpha please build the report' });
  await settle(person.rt);
  await wake(person, fine);
  const se = person.store.state.sessions[person.alpha.id];
  assert.equal(agentState(se).state, 'you', 'the person’s message still waits on them');
  assert.equal(se.needs?.itemId, failedReply(person).id);
  assert.equal(failedReply(person).ownWake, undefined);
});
