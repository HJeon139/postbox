// A Stop reaches a turn while another one, started by Send now, still waits behind it. The waiting one had taken its
// entries already: the person’s message, and Postbox’s notices riding it, such as the person’s Resolve on a review. It
// never reached the agent, so the Stop gives them back to the inbox, where each waits or is stopped by its own rule
// (designs/architecture/services.md, “The end of a turn”).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { Runtime } from '../server/runtime.mjs';
import { held, ScriptedAdapter, settle, setup, sleep } from './side-threads-fixture.mjs';

const NOTICE = '[Postbox] The person resolved critic-1 on your review “plan” (revision 1).';

/**
 * @beta in the turn of the person’s first Send now, with a second Send now’s turn waiting behind it, pressed while the
 * turn before both was still stopping. @param {(f: any) => string} second  sends what waits second, and gives its entry’s id
 */
async function twoSentNow(second) {
  const f = setup();
  const [first, busy] = [held(), held()];
  f.adapter.next.push(first.step, busy.step);
  f.rt.sendMessage(f.t.id, { text: '@beta start' });
  await sleep(5);
  const one = f.rt.sendMessage(f.t.id, { text: '@beta change of plan' }).queued[0].id;
  const two = second(f);
  f.rt.sendQueuedNow(f.t.id, one);
  f.rt.delivery.send({ sessionId: f.beta.id, threadId: f.t.id, source: 'notice', text: NOTICE }, { wake: false });
  f.rt.sendQueuedNow(f.t.id, two);
  first.release();
  for (let i = 0; i < 200 && !f.rt.turns.get(f.beta.id)?.pending.length; i++) await sleep(5);
  assert.equal(f.rt.turns.get(f.beta.id)?.pending.length, 1, 'the second waits behind the first');
  await sleep(5);
  const states = () => f.rt.delivery.inbox(f.beta.id).map((/** @type {any} */ e) => e.state);
  const calls = () => f.adapter.calls.filter((/** @type {any} */ c) => c.sessionId === f.beta.id);
  /** What @beta was given to answer, a message at a time: not what its turns name of the room. */
  const asked = () =>
    calls().flatMap((/** @type {any} */ c) => c.parts.filter((/** @type {any} */ m) => m.kind !== 'notice').map((/** @type {any} */ m) => m.text));
  const noticed = () => calls().filter((/** @type {any} */ c) => JSON.stringify(c).includes('The person resolved critic-1')).length;
  return { ...f, busy, states, asked, noticed, two };
}
const fromPerson = (/** @type {any} */ f) => f.rt.sendMessage(f.t.id, { text: '@beta and one thing more' }).queued[0].id;

for (const by of /** @type {const} */ (['you', 'hung']))
  test(`a Stop (${by}) of the turn before it leaves the person’s message and the notice with it to be read next, once`, async () => {
    const f = await twoSentNow(fromPerson);
    f.rt.stop(f.beta.id, { by });
    f.busy.release();
    await settle(f.rt);
    assert.deepEqual(f.asked(), ['@beta start', '@beta change of plan', '@beta and one thing more']);
    assert.equal(f.noticed(), 1);
    assert.deepEqual(new Set(f.states()), new Set(['delivered']), 'and nothing is left taken');
  });

test('another Send now, of a third message, leaves the second to wait for its turn too', async () => {
  const f = await twoSentNow(fromPerson);
  const three = f.rt.sendMessage(f.t.id, { text: '@beta no, this first' }).queued[0].id;
  f.rt.sendQueuedNow(f.t.id, three);
  f.busy.release();
  await settle(f.rt);
  assert.deepEqual(f.asked(), ['@beta start', '@beta change of plan', '@beta no, this first', '@beta and one thing more']);
  assert.equal(f.noticed(), 1);
  assert.deepEqual(new Set(f.states()), new Set(['delivered']));
});

test('an agent’s message sent now is stopped with the turn it waits behind, as any of an agent’s, and its sender hears so', async () => {
  const f = await twoSentNow((x) => {
    x.rt.agentWake(x.alpha.id, 'beta', 'Wake W from alpha.');
    return x.rt.delivery.waiting(x.beta.id).find((/** @type {any} */ e) => e.source === 'mention').id;
  });
  f.rt.stop(f.beta.id, { by: 'you' });
  f.busy.release();
  await settle(f.rt);
  const entry = f.rt.delivery.inbox(f.beta.id).find((/** @type {any} */ e) => e.id === f.two);
  assert.equal(entry.state, 'stopped');
  assert.deepEqual(f.asked(), ['@beta start', '@beta change of plan']);
  const told = f.rt.store.pending.session(f.alpha.id).context ?? [];
  assert.equal(told.filter((/** @type {string} */ c) => /was stopped before it answered your message/.test(c)).length, 1);
  // The notice isn’t the agent’s message: it rides the next turn, whatever starts it.
  f.rt.sendMessage(f.t.id, { text: '@beta carry on' });
  await settle(f.rt);
  assert.equal(f.noticed(), 1);
});

test('a shutdown leaves what waits taken, and the restart gives the message and the notice once', async () => {
  const f = await twoSentNow(fromPerson);
  const stopping = f.rt.stopTurns({ graceMs: 1000 });
  f.busy.release();
  await stopping;
  const waited = () => f.rt.delivery.inbox(f.beta.id).filter((/** @type {any} */ e) => e.id === f.two || e.source === 'notice');
  assert.deepEqual(
    waited().map((/** @type {any} */ e) => e.state),
    ['taken', 'taken'],
    'no one gives them back, or starts a turn from them, as Postbox goes',
  );
  assert.deepEqual(f.asked(), ['@beta start', '@beta change of plan']);
  // Postbox starts again over the same store.
  const adapter = new ScriptedAdapter();
  const config = { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 };
  const rt = new Runtime({ store: f.store, adapters: new AdapterRegistry().register(adapter), config });
  adapter.rt = rt;
  rt.drainAll();
  await settle(rt);
  const given = adapter.calls.filter((/** @type {any} */ c) => c.sessionId === f.beta.id);
  const parts = given.flatMap((/** @type {any} */ c) => c.parts.map((/** @type {any} */ m) => m.text));
  assert.equal(parts.filter((/** @type {string} */ text) => text === '@beta and one thing more').length, 1);
  assert.equal(given.filter((/** @type {any} */ c) => JSON.stringify(c.message).includes('The person resolved critic-1')).length, 1);
  assert.deepEqual(
    waited().map((/** @type {any} */ e) => e.state),
    ['delivered', 'delivered'],
  );
});
