// The acceptance mark (designs/architecture/background-processes.md, “When a message counts as delivered”): a taken
// entry’s `acceptedAt` belongs to one take. The turn’s settlement delivers it, and every way back to waiting clears it,
// so a resend never shows as accepted before its own replay.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bus } from '../server/bus.mjs';
import { Delivery } from '../server/delivery.mjs';
import { Running } from '../server/running.mjs';
import { Store } from '../server/store.mjs';

/** One entry for beta, taken by turn tu_1 (Send now’s takeOne) and marked accepted. */
function accepted() {
  const store = new Store(null);
  store.emit('session', { id: 'se_b', handle: 'beta', personaId: 'p_beta', threadId: 'th_c', state: 'idle' });
  const running = new Running();
  running.begin({ sessionId: 'se_b' });
  const delivery = new Delivery({ store, bus: new Bus(), running, chainHeld: () => false, sizeOf: () => 0 });
  const e = delivery.send({ sessionId: 'se_b', threadId: 'th_c', source: 'mention', itemId: 'it_1', from: 'alpha' });
  delivery.takeOne('se_b', e.id, 'tu_1');
  delivery.accepted('se_b', 'tu_1');
  const now = () => delivery.inbox('se_b').find((x) => x.id === e.id);
  assert.equal(now()?.state, 'taken', 'accepted, still taken');
  assert.equal(typeof now()?.acceptedAt, 'number');
  return { delivery, now };
}

test('the mark is set once, on the take it names: a second replay keeps the first time, another turn marks nothing', () => {
  const { delivery, now } = accepted();
  const at = now()?.acceptedAt;
  // A later clock, so a second mark would show: the first one wins.
  const realNow = Date.now;
  Date.now = () => realNow() + 60_000;
  try {
    delivery.accepted('se_b', 'tu_1');
    delivery.accepted('se_b', 'tu_other');
  } finally {
    Date.now = realNow;
  }
  assert.equal(now()?.acceptedAt, at);
});

test('settled, the entry is delivered with its mark', () => {
  const { delivery, now } = accepted();
  delivery.turnEnded({ sessionId: 'se_b', turnId: 'tu_1' });
  assert.equal(now()?.state, 'delivered');
});

for (const [how, back] of /** @type {[string, (d: Delivery) => void][]} */ ([
  ['a lost turn’s resend (turnFailed)', (d) => d.turnFailed({ sessionId: 'se_b', turnId: 'tu_1', lost: true })],
  ['the person’s Retry', (d) => d.retry('tu_1', [])],
  ['a restart’s reopening (start)', (d) => d.start()],
  ['a message the process never took (untake)', (d) => d.untake('se_b', 'tu_1')],
]))
  test(`back to waiting by ${how}, the entry is untaken and its mark is cleared`, () => {
    const { delivery, now } = accepted();
    back(delivery);
    assert.equal(now()?.state, 'waiting');
    assert.equal(now()?.takenBy, null);
    assert.equal(now()?.acceptedAt, null, 'the mark belonged to the take that ended');
  });

// Found in the integrator’s review of #2185: with the entry not yet marked, another turn’s replay marks nothing, so a
// replay is matched to the take it belongs to, not to any taken entry in the session.
test('another turn’s replay doesn’t mark an entry this turn took and hasn’t had replayed', () => {
  const store = new Store(null);
  store.emit('session', { id: 'se_b', handle: 'beta', personaId: 'p_beta', threadId: 'th_c', state: 'idle' });
  const running = new Running();
  running.begin({ sessionId: 'se_b' });
  const delivery = new Delivery({ store, bus: new Bus(), running, chainHeld: () => false, sizeOf: () => 0 });
  const e = delivery.send({ sessionId: 'se_b', threadId: 'th_c', source: 'mention', itemId: 'it_1', from: 'alpha' });
  delivery.takeOne('se_b', e.id, 'tu_1');
  delivery.accepted('se_b', 'tu_other');
  assert.equal(delivery.inbox('se_b').find((x) => x.id === e.id)?.acceptedAt ?? null, null);
});
