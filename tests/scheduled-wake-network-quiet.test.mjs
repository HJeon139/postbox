// A scheduled wake’s turn the network took goes again on its own (#466), so it raises no alarm: nothing blocking and
// no needs-you, as the person could do no more than Postbox already does (AGENTS.md, “No unactionable alarms”). Its
// row says when it retries instead. A wake that failed for any other reason, or whose retries ran out, still fails as
// any turn does, and the person hears so then. Each backend’s network mark reaches it: Claude Code’s and Codex’s
// `network` (withNetwork), Kiro’s socket code, and a host Postbox can’t reach.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withNetwork } from '../server/harness-failure.mjs';
import { failure } from '../server/remote/ssh-failures.mjs';
import { fireScheduledWake } from '../server/scheduled-wakes.mjs';
import { agentState } from '../shared/agent-state.mjs';
import { needsYouNow } from '../shared/needs.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

/** The marks each backend puts on a turn the network took, as server/harness-failure.mjs reads them. */
const NETWORK_MARKS = {
  'Claude Code or Codex (withNetwork)': () => withNetwork(new Error('API Error: Connection error.'), true),
  'Kiro (a socket code)': () => Object.assign(new Error('read EADDRNOTAVAIL'), { code: 'EADDRNOTAVAIL' }),
  'a host Postbox can’t reach': () => failure('unreachable', 'the test host', { code: 255, stderr: 'ssh: Network is unreachable' }),
};

/** setup()’s room, with the notices it raises and a fire that doesn’t wait for the wake’s timer. */
function room() {
  const f = setup();
  /** @type {any[]} */
  const heard = [];
  f.store.subscribe((/** @type {any} */ ev) => ev.type === 'notify' && heard.push(ev.data));
  const blocking = () => heard.filter((n) => n.level === 'blocking').map((n) => n.title);
  const fire = async (/** @type {any} */ sc) => {
    clearTimeout(f.rt.timers.get(sc.id));
    fireScheduledWake(f.rt, sc.id);
    await settle(f.rt);
  };
  const alphaNow = () => f.store.state.sessions[f.alpha.id];
  const lastReply = (/** @type {string} */ threadId) => f.store.items(threadId).findLast((/** @type {any} */ i) => i.kind === 'agent');
  return { ...f, blocking, fire, alphaNow, lastReply };
}

for (const [backend, lost] of Object.entries(NETWORK_MARKS))
  test(`a wake lost to the network and re-armed raises no alarm, and its row says when it retries: ${backend}`, async () => {
    const f = room();
    const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Check the run.' });
    f.adapter.next.push(async () => {
      throw lost();
    });
    await f.fire(sc);

    const retry = f.store.state.schedules[sc.id];
    assert.equal(retry?.running, false, 'the wake is pending again');
    assert.deepEqual(f.blocking(), [], 'nothing blocking: Postbox is already retrying');
    assert.equal(needsYouNow(f.alphaNow()), false, 'the agent doesn’t need the person');
    assert.deepEqual(agentState(f.alphaNow()), { state: 'retrying', detail: '', until: retry.at });
    assert.equal(f.lastReply(sc.threadId).wakeRetry, true, 'its failed reply’s callout is quiet');
    f.rt.cancelSchedule(sc.id);
  });

test('a wake whose retry succeeds leaves the agent idle', async () => {
  const f = room();
  const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Check the run.' });
  f.adapter.next.push(async () => {
    throw withNetwork(new Error('API Error: Connection error.'), true);
  });
  await f.fire(sc);
  f.adapter.next.push(async (ctx) => ctx.text('The run is done.'));
  await f.fire(sc);

  assert.equal(f.store.state.schedules[sc.id], undefined);
  assert.equal(agentState(f.alphaNow()).state, 'idle');
  assert.equal(needsYouNow(f.alphaNow()), false, 'the reply its retry replaced doesn’t need the person');
  assert.deepEqual(f.blocking(), []);
});

test('a wake retry you cancel no longer says it retries', async () => {
  const f = room();
  const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Check the run.' });
  f.adapter.next.push(async () => {
    throw withNetwork(new Error('API Error: Connection error.'), true);
  });
  await f.fire(sc);
  f.rt.cancelSchedule(sc.id);

  assert.equal(agentState(f.alphaNow()).state, 'failed');
});

test('a wake that fails for another reason still fails and tells the person', async () => {
  const f = room();
  const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Check the run.' });
  f.adapter.next.push(async () => {
    throw new Error('The agent stopped unexpectedly.');
  });
  await f.fire(sc);

  assert.equal(f.store.state.schedules[sc.id], undefined, 'not retried');
  assert.deepEqual(f.blocking(), ['@alpha’s reply failed']);
  assert.equal(f.alphaNow().needs?.kind, 'failed');
  assert.equal(needsYouNow(f.alphaNow()), true);
  assert.equal(f.lastReply(sc.threadId).wakeRetry, undefined);
});

test('a wake whose network retries ran out fails and tells the person', async () => {
  const f = room();
  const sc = f.rt.schedule(f.alpha.id, { inMs: 60_000, note: 'Check the run.' });
  f.adapter.next.push(async () => {
    throw withNetwork(new Error('API Error: Connection error.'), true);
  });
  await f.fire(sc);
  assert.deepEqual(f.blocking(), []);
  // Its first failure was an hour ago: the retry window has run out (scheduled-wakes.mjs, retryWake).
  const retry = f.store.state.schedules[sc.id];
  f.store.emit('schedule', { ...retry, firstFailureAt: Date.now() - 60 * 60_000 });
  f.adapter.next.push(async () => {
    throw withNetwork(new Error('API Error: Connection error.'), true);
  });
  await f.fire(sc);

  assert.equal(f.store.state.schedules[sc.id], undefined, 'the wake stopped');
  assert.equal(f.store.item(sc.threadId, sc.itemId).retryStopped, true);
  assert.deepEqual(f.blocking(), ['@alpha’s reply failed']);
  assert.equal(f.alphaNow().needs?.kind, 'failed');
  assert.equal(needsYouNow(f.alphaNow()), true);
});
