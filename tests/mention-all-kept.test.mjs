// What a message that says @all keeps, and what its agents are given of it (#2261; designs/rooms-at-scale.md, “@all:
// every agent in the room”): whom it reached, an edit or a Remove while it waits, and the line beside its words.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import { entrySize } from '../server/turns.mjs';
import { requestOf } from '../server/write-intent.mjs';
import { HOP_LIMIT } from '../shared/limits.mjs';
import * as arrange from './arrange.mjs';
import { alphaSays, NOTE, room } from './mention-all-fixture.mjs';
import { held, settle, sleep } from './side-threads-fixture.mjs';
import { readOf } from './turn-parts.mjs';

/** Every agent busy, with the person’s message waiting for each of those it went to. */
async function waiting(/** @type {string} */ text) {
  const f = room();
  const busy = [held(), held(), held()];
  f.adapter.next.push(...busy.map((b) => b.step));
  f.rt.sendMessage(f.t.id, { text: '@alpha @beta @gamma the long job' });
  await sleep(5);
  const { item } = f.rt.sendMessage(f.t.id, { text });
  const entry = (/** @type {any} */ se) => arrange.waitingEntries(f.rt, se.id)[0];
  const release = async () => {
    for (const b of busy) b.release();
    await settle(f.rt);
  };
  return { ...f, item, entry, release, now: () => f.store.item(f.t.id, item.id) };
}

test('an edit that keeps @all stays with the agents still waiting for it, one removed for left out', async () => {
  const f = await waiting('@all read teh plan');
  f.rt.cancelQueued(f.t.id, f.entry(f.gamma).id);
  f.rt.editQueued(f.t.id, f.entry(f.alpha).id, '@all read the plan');
  assert.equal(f.now().text, '@all read the plan');
  assert.deepEqual([f.entry(f.alpha)?.itemId, f.entry(f.beta)?.itemId, f.entry(f.gamma)], [f.item.id, f.item.id, undefined]);
  await f.release();
});

test('an edit from @all to one name leaves the rest out, and no longer says it went to everyone', async () => {
  const f = await waiting('@all read the plan');
  f.rt.editQueued(f.t.id, f.entry(f.alpha).id, '@alpha read the plan');
  assert.equal(f.entry(f.beta), undefined);
  f.adapter.calls.length = 0;
  await f.release();
  assert.ok(f.adapter.calls.some((/** @type {any} */ c) => /read the plan/.test(readOf(c))));
  for (const c of f.adapter.calls) assert.doesNotMatch(readOf(c), /went to every agent/);
});

test('an edit can’t add @all to a message sent without it', async () => {
  const f = await waiting('@alpha read the plan');
  assert.throws(() => f.rt.editQueued(f.t.id, f.entry(f.alpha).id, '@all read the plan'), { status: 409, message: /who it’s for/ });
  assert.equal(f.now().text, '@alpha read the plan');
  await f.release();
});

test('an edit that names no one still goes to them all, and says so', async () => {
  const f = await waiting('@all read teh plan');
  f.rt.editQueued(f.t.id, f.entry(f.alpha).id, 'read the plan');
  assert.equal(f.now().toAll, true);
  f.rt.editQueued(f.t.id, f.entry(f.alpha).id, '@all read the plan');
  f.adapter.calls.length = 0;
  await f.release();
  assert.equal(f.adapter.calls.filter((/** @type {any} */ c) => NOTE.test(readOf(c))).length, 3);
});

test('an edit to @all and a name leaves no one out', async () => {
  const f = await waiting('@all read the plan');
  f.rt.editQueued(f.t.id, f.entry(f.alpha).id, '@all read the plan, @alpha first');
  for (const se of [f.alpha, f.beta, f.gamma]) assert.equal(f.entry(se)?.itemId, f.item.id, se.handle);
  await f.release();
});

test('at the chain’s cap an @all keeps only the agents it reached, and its writer hears of the others', async () => {
  const f = room();
  f.adapter.next.push(async (/** @type {any} */ c) => {
    arrange.setThread(f.rt, f.t.id, { hops: HOP_LIMIT - 1 });
    c.text('@all next step');
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha go' });
  await settle(f.rt);
  const said = f.items().find((/** @type {any} */ x) => x.text === '@all next step');
  assert.deepEqual(said.to, ['beta']);
  assert.ok(f.store.state.sessions[f.alpha.id].context.some((/** @type {string} */ x) => /Your mention of @gamma woke no one/.test(x)));
});

test('at the chain’s cap open_topic keeps only the agents its @all reached', async () => {
  const f = room();
  const root = await alphaSays(f, 'Here is the plan.');
  arrange.setThread(f.rt, f.t.id, { hops: HOP_LIMIT - 1 });
  const { threadId, itemId } = f.rt.toolsFor(f.alpha.id).open_topic({ itemId: root.id, message: '@all review this' });
  assert.deepEqual(f.store.item(threadId, itemId).to, ['beta']);
  await settle(f.rt);
});

test('a mention by name keeps no list on an agent’s message, and its turn counts as addressed to an agent', async () => {
  const f = room();
  let turn;
  f.adapter.next.push(async (/** @type {any} */ c) => {
    turn = f.rt.turns.get(f.alpha.id);
    c.text('@beta look');
  });
  f.rt.sendMessage(f.t.id, { text: '@alpha go' });
  await settle(f.rt);
  const said = f.items().find((/** @type {any} */ x) => x.text === '@beta look');
  assert.deepEqual([said.to, said.toAll, turn.named, turn.addressed], [undefined, undefined, true, true]);
});

test('a retired session is no agent of the room’s', async () => {
  const f = room();
  arrange.setSession(f.rt, f.gamma.id, { retiredFork: true });
  const { item } = f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  assert.deepEqual([...f.store.item(f.t.id, item.id).to].sort(), ['alpha', 'beta']);
});

test('an agent’s @all given alone, by Send now on its waiting entry, says it went to everyone', async () => {
  const f = room();
  const busy = held();
  f.adapter.next.push(busy.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the long job' });
  await sleep(5);
  f.adapter.next.push(async (/** @type {any} */ c) => c.text('@all new plan'));
  f.rt.sendMessage(f.t.id, { text: '@alpha go' });
  await sleep(20);
  const [entry] = arrange.waitingEntries(f.rt, f.beta.id);
  f.adapter.calls.length = 0;
  f.rt.sendQueuedNow(f.t.id, entry.id);
  busy.release();
  await settle(f.rt);
  const call = f.turnsOf(f.beta).find((/** @type {any} */ c) => c.message.text === '@all new plan');
  assert.match(formatMessage(call.message), NOTE);
});

test('the line is never among the person’s words, which a permission check reads as what they asked for', async () => {
  const f = room();
  let said = null;
  f.adapter.next.push(async (/** @type {any} */ c) => {
    said = requestOf(f.rt, f.rt.turns.get(f.alpha.id))?.said ?? null;
    c.text('ok');
  });
  f.rt.sendMessage(f.t.id, { text: '@all @alpha open the PR' });
  await settle(f.rt);
  assert.deepEqual(said, ['@all @alpha open the PR']);
});

test('the line counts toward what a turn’s entries may take', async () => {
  const f = room();
  const { item } = f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  const entry = f.rt.delivery.entriesFrom(item.id)[0];
  const size = entrySize(f.store)(entry);
  arrange.setItem(f.rt, f.t.id, item.id, { toAll: false });
  assert.ok(size - entrySize(f.store)(entry) > 100);
});
