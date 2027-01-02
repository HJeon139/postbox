// A name inside quotation marks asks for no agent the room doesn’t have (#1975), through the path a final reply’s
// mentions take to agentWake: no add card, and no wait on the person. An agent in the room still wakes on it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settle, setup } from './side-threads-fixture.mjs';

/** @alpha’s reply to the person’s message, with its mentions handed over as a final reply’s are. */
async function replied(reply, then = []) {
  const ctx = setup();
  const { rt, adapter, t } = ctx;
  adapter.next.push(async (c) => c.text(reply), ...then);
  rt.sendMessage(t.id, { text: '@alpha what did the 1.9 retro decide?' });
  await settle(rt);
  return { ...ctx, cards: ctx.store.items(t.id).filter((i) => i.kind === 'hop' && i.join) };
}

test('a reply that quotes “… @gamma …”, an agent not in the room, raises no card and leaves @alpha needing no one', async () => {
  const { store, alpha, cards } = await replied('The transcript has “9:00 AM You @gamma what did the 1.9 retro decide…” and no answer.');
  assert.deepEqual(cards, []);
  assert.equal(store.state.sessions[alpha.id].needs ?? null, null);
});

test('the same name outside quotes still asks the person to add @gamma', async () => {
  const { store, alpha, cards } = await replied('@gamma what did the 1.9 retro decide?');
  assert.deepEqual(
    cards.map((c) => [c.from, c.to, c.status]),
    [['alpha', 'gamma', 'open']],
  );
  assert.equal(store.state.sessions[alpha.id].needs?.kind, 'hop');
});

test('an agent in the room named inside quotes still wakes', async () => {
  const { adapter, beta, cards } = await replied('The log has “You @beta what did the retro decide?”.', [async (c) => c.text('It chose the queue.')]);
  assert.deepEqual(cards, []);
  assert.ok(
    adapter.calls.some((x) => x.sessionId === beta.id),
    '@beta took a turn',
  );
});

test('the waker is told why no one was asked', () => {
  const { rt, store, t, alpha } = setup();
  const r = rt.agentWake(alpha.id, 'gamma', 'It read “You @gamma what did the retro decide…”.', { prose: true });
  assert.equal(r.ok, false);
  assert.match(r.message, /named @gamma only inside quotation marks, so no one was asked to add it/);
  assert.equal(store.items(t.id).filter((i) => i.kind === 'hop').length, 0);
});
