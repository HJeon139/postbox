// #2113: a turn's own items through an index by turnId, beside the item index (designs/508/2113-turn-items.md, its
// invariants T1 to T3), so a turn's start and end don't filter the whole thread for them.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { publicState } from '../server/public-state.mjs';
import { Store } from '../server/store.mjs';
import { turnItemsOf } from '../shared/item-index.mjs';
import { apply, emptyState } from '../shared/state.mjs';
import { heldStore } from './stop-reply-fixture.mjs';

const TURNS = ['tu_a', 'tu_b', 'tu_c'];
const filtered = (/** @type {any[]} */ list, /** @type {string} */ turnId) => list.filter((x) => x?.turnId === turnId);

/** A small seeded generator. @param {number} seed */
function random(seed) {
  let s = seed;
  return (/** @type {number} */ m) => {
    s = (s * 1103515245 + 12345) % 2 ** 31;
    return s % m;
  };
}

/**
 * T1’s stream on one thread: adds with and without a turn, patches that set turnId (as askAgain, an asking block’s
 * update in place and an app’s update when last do) or another field, moves with and without a turnId, and loads (the
 * list replaced by a copy). The index is read, and checked against the filter, after about half the events, so some
 * patches land on positions it hasn’t reached yet, and some on positions lower than others of the same turn.
 * @param {number} seed @param {number} steps
 */
function stream(seed, steps) {
  const s = emptyState();
  const rand = random(seed);
  let next = 0;
  const check = () => {
    const list = s.items.t1 ?? [];
    for (const t of TURNS) assert.deepEqual(turnItemsOf(list, t), filtered(list, t), `seed ${seed}, ${t}`);
  };
  for (let k = 0; k < steps; k++) {
    const list = s.items.t1 ?? [];
    const pick = list[rand(Math.max(list.length, 1))]?.id;
    const turn = TURNS[rand(TURNS.length)];
    const op = list.length ? rand(6) : 0;
    if (op === 0) apply(s, 'item.add', { threadId: 't1', item: { id: `it_${next++}`, kind: 'agent', ...(rand(4) ? { turnId: turn } : {}) } });
    else if (op === 1 || op === 2) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { turnId: turn } });
    else if (op === 3) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { status: `s${k}` } });
    else if (op === 4)
      apply(s, 'item.move', {
        threadId: 't1',
        id: pick,
        stub: { id: `st_${next++}`, kind: 'moved', itemId: pick, ...(rand(2) ? { turnId: turn } : {}) },
        patch: rand(2) ? { turnId: turn } : {},
      });
    else s.items.t1 = [...list]; // a load: a new list, and its own index
    if (rand(2)) check();
  }
  check();
}

test('#2113 T1: a turn’s items through the index equal a filter of the thread, after adds, patches, moves and loads', () => {
  for (let seed = 1; seed <= 300; seed++) stream(seed, 80);
});

test('#2113 T1 and T3: a patch that sets turnId on an item already indexed puts it in its new turn, in list order', () => {
  const s = emptyState();
  for (let i = 0; i < 6; i++) apply(s, 'item.add', { threadId: 't1', item: { id: `it_${i}`, kind: 'block', turnId: i < 3 ? 'tu_old' : 'tu_new' } });
  const list = s.items.t1;
  assert.deepEqual(
    turnItemsOf(list, 'tu_new').map((x) => x.id),
    ['it_3', 'it_4', 'it_5'],
    'indexed',
  );
  // askAgain re-ties an open card from an earlier turn to the running one (server/ask-again.mjs).
  apply(s, 'item.patch', { threadId: 't1', id: 'it_1', patch: { turnId: 'tu_new' } });
  assert.deepEqual(
    turnItemsOf(list, 'tu_new').map((x) => x.id),
    ['it_1', 'it_3', 'it_4', 'it_5'],
    'the card joins the new turn, in its place',
  );
  assert.deepEqual(
    turnItemsOf(list, 'tu_old').map((x) => x.id),
    ['it_0', 'it_2'],
    'and leaves the old one',
  );
  apply(s, 'item.patch', { threadId: 't1', id: 'it_1', patch: { turnId: 'tu_new' } });
  assert.deepEqual(
    turnItemsOf(list, 'tu_new').map((x) => x.id),
    ['it_1', 'it_3', 'it_4', 'it_5'],
    'patched twice, listed once',
  );
});

test('#2113 T2: the turn index is never in the state', () => {
  const plain = emptyState();
  const looked = emptyState();
  for (const s of [plain, looked])
    for (let i = 0; i < 40; i++) {
      apply(s, 'item.add', { threadId: 't1', item: { id: `it_${i}`, kind: 'agent', turnId: TURNS[i % 3] } });
      if (i % 5 === 4) apply(s, 'item.patch', { threadId: 't1', id: `it_${i - 2}`, patch: { turnId: 'tu_a' } });
    }
  for (const t of TURNS) turnItemsOf(looked.items.t1, t);
  assert.equal(JSON.stringify(looked), JSON.stringify(plain));
  assert.equal(JSON.stringify(publicState(looked)), JSON.stringify(publicState(plain)));
  assert.ok(
    Reflect.ownKeys(looked.items.t1).every((k) => k === 'length' || /^\d+$/.test(String(k))),
    'the list carries no index of its own',
  );
});

test('#2113 store.pending.turnItems reads a turn’s items as written: a held add and a held patch count, the published list doesn’t have them', async () => {
  const h = await heldStore();
  const store = h.store;
  store.emit('item.add', { threadId: 't1', item: { id: 'it_1', kind: 'agent', turnId: 'tu_1' } });
  store.emit('item.add', { threadId: 't1', item: { id: 'it_2', kind: 'block', turnId: 'tu_0' } });
  await store.flush();
  assert.deepEqual(
    store.pending.turnItems('t1', 'tu_1').map((x) => x.id),
    ['it_1'],
  );
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  store.emit('item.add', { threadId: 't1', item: { id: 'it_3', kind: 'agent', turnId: 'tu_1' } });
  store.emit('item.patch', { threadId: 't1', id: 'it_2', patch: { turnId: 'tu_1' } });
  assert.deepEqual(
    store.pending.turnItems('t1', 'tu_1').map((x) => x.id),
    ['it_1', 'it_2', 'it_3'],
    'held, as written',
  );
  assert.deepEqual(
    turnItemsOf(store.items('t1'), 'tu_1').map((x) => x.id),
    ['it_1'],
    'not yet published',
  );
  h.release();
  await commit;
  await store.flush();
  assert.deepEqual(
    store.pending.turnItems('t1', 'tu_1').map((x) => x.id),
    ['it_1', 'it_2', 'it_3'],
    'published',
  );
  await store.close();
});

test('#2113 a store with no thread gives a turn no items', () => {
  assert.deepEqual(new Store(null).pending.turnItems('t_none', 'tu_1'), []);
});
