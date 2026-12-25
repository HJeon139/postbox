// What doesn’t put a failure behind its agent (#2646; server/worked-past.mjs): only a later turn of its own that ends
// well does. One the person stopped, one a restart cut off, one whose message its process never took, and one that failed
// too leave it failed, even for a failure of its own wake, which a good end would have ended. And a good end at the very
// time of the failed reply is before it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { dismissFailed } from '../server/card-needs.mjs';
import { settleInterrupted } from '../server/restart-sweep.mjs';
import { Runtime } from '../server/runtime.mjs';
import { failedNow, ownWake } from '../server/worked-past.mjs';
import { boom, fine, wake } from './failed-wake-fixture.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';

/** @alpha’s own wake failed: the failure a later good end would end. */
async function wakeFailed() {
  const f = setup();
  await wake(f, boom);
  const failed = f.store.items(f.t.id).find((/** @type {any} */ x) => x.kind === 'agent' && x.status === 'failed');
  assert.ok(failed?.ownWake, 'its own wake failed');
  return { f, failed };
}

/** Whether @alpha is still failed for that reply, as its state and as any later reading of its need would say. */
function stillFailed(/** @type {any} */ rt, /** @type {any} */ f, /** @type {any} */ failed) {
  const se = rt.store.state.sessions[f.alpha.id];
  assert.equal(se.state, 'failed');
  assert.equal(se.needs?.itemId, failed.id);
  assert.equal(rt.turnService.asks.nextNeed(se)?.itemId, failed.id, 'a later reading of the need finds the failure too');
}

test('#2646 a later wake the person stops doesn’t end a failure', async () => {
  const { f, failed } = await wakeFailed();
  const work = held();
  await wake(f, work.step, { wait: false });
  await sleep(5);
  f.rt.stop(f.alpha.id, { by: 'you' });
  work.release();
  await settle(f.rt);
  stillFailed(f.rt, f, failed);
});

test('#2646 a later wake a restart cuts off doesn’t end a failure', async () => {
  const { f, failed } = await wakeFailed();
  await wake(
    f,
    async (c) => {
      c.text('Checking the run.');
      await new Promise(() => {}); // cut off by the restart
    },
    { wait: false },
  );
  await sleep(5);
  const rt = new Runtime({
    store: f.store,
    adapters: new AdapterRegistry().register(f.adapter),
    config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 },
  });
  settleInterrupted(rt);
  stillFailed(rt, f, failed);
});

test('#2646 a later wake its process never took doesn’t end a failure', async () => {
  const { f, failed } = await wakeFailed();
  // Its live process turned the message away (live-admit.mjs, notTaken): the turn ends as a stop does, and its message
  // goes back to wait, whose turn then fails.
  const notTaken = async () => {
    throw Object.assign(new Error('Claude Code ended before it took the message.'), { name: 'AbortError', notTaken: true });
  };
  await wake(f, notTaken, { wait: false });
  f.adapter.next.push(boom);
  await settle(f.rt);
  const newer = f.store.items(f.t.id).findLast((/** @type {any} */ x) => x.kind === 'agent' && x.status === 'failed');
  assert.notEqual(newer.id, failed.id, 'the put-back message’s turn failed');
  dismissFailed(f.rt, f.t.id, newer.id);
  await settle(f.rt);
  stillFailed(f.rt, f, failed);
});

test('#2646 a later wake that fails too doesn’t end a failure: the newer one is the need', async () => {
  const { f, failed } = await wakeFailed();
  await wake(f, boom);
  const se = f.store.state.sessions[f.alpha.id];
  const newer = f.store.items(f.t.id).findLast((/** @type {any} */ x) => x.kind === 'agent' && x.status === 'failed');
  assert.notEqual(newer.id, failed.id);
  assert.deepEqual([se.state, se.needs?.itemId], ['failed', newer.id]);
  assert.equal(failedNow(se, failed), 'failed', 'the older one isn’t past either');
  await wake(f, fine);
  assert.deepEqual([f.store.state.sessions[f.alpha.id].state, f.store.state.sessions[f.alpha.id].needs], ['idle', null], 'a good end ends both');
});

test('#2646 a good end at the very time of the failed reply came before it, and one a moment later after it', () => {
  const it = { at: 1000, ownWake: true };
  assert.equal(failedNow({ workedAt: 1000 }, it), 'failed');
  assert.equal(failedNow({ workedAt: 1001 }, it), null);
  assert.equal(failedNow({ workedAt: 1001 }, { at: 1000 }), 'owed', 'a reply that isn’t marked its own wake’s, older ones too, stays owed');
  assert.equal(failedNow({}, it), 'failed', 'an agent that never ended well since');
});

test('#2646 only a turn that took its own wake and notices alone was its own wake', () => {
  const asked = (/** @type {string} */ kind) => ({ asked: { message: { kind } } });
  const took = (/** @type {string[]} */ ...sources) => sources.map((source) => ({ source }));
  assert.equal(ownWake({}, took('scheduled')), true);
  assert.equal(ownWake({}, took('scheduled', 'notice')), true);
  assert.equal(ownWake({}, took('notice')), false, 'a notice starts no turn of its own');
  for (const other of ['person', 'mention', 'answer', 'task', 'check', 'review'])
    assert.equal(ownWake({}, took('scheduled', other)), false, `with a ${other} entry`);
  assert.equal(ownWake({}, [{ source: 'scheduled', message: { news: true } }]), false, 'a checks wake that carried GitHub’s news (#2711)');
  assert.equal(ownWake(asked('wake'), []), true, 'a wake run with no entries');
  assert.equal(ownWake({ asked: { message: { kind: 'wake', news: true } } }, []), false, 'and one run with no entries');
  assert.equal(ownWake(asked('user'), []), false);
  assert.equal(ownWake({}, []), false);
});
