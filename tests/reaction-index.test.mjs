// #2113: the reactions an agent hasn't been told of were found by reading every item of the thread, at each turn's
// start. Through an index of the items with reactions (shared/marked-items.mjs), a turn reads only those.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { reactionLines } from '../server/thread-catch-up.mjs';
import { markedItemsOf } from '../shared/marked-items.mjs';
import { apply, emptyState } from '../shared/state.mjs';

const reacted = (/** @type {any[]} */ list) => list.filter((x) => x?.reactions?.length);

/** A small seeded generator. @param {number} seed */
function random(seed) {
  let s = seed;
  return (/** @type {number} */ m) => {
    s = (s * 1103515245 + 12345) % 2 ** 31;
    return s % m;
  };
}

/**
 * One thread's stream: adds with and without reactions, patches that set reactions (some to none, as taking the last
 * one back does) or another field, moves, and loads (the list replaced by a copy). Read and checked against the filter
 * after about half the events, so some patches land on positions the index hasn't reached yet.
 * @param {number} seed @param {number} steps
 */
function stream(seed, steps) {
  const s = emptyState();
  const rand = random(seed);
  let next = 0;
  const some = () => (rand(3) ? [{ emoji: '👍', at: next }] : []);
  const check = () => {
    const list = s.items.t1 ?? [];
    assert.deepEqual(markedItemsOf(list, 'reacted'), reacted(list), `seed ${seed}`);
  };
  for (let k = 0; k < steps; k++) {
    const list = s.items.t1 ?? [];
    const pick = list[rand(Math.max(list.length, 1))]?.id;
    const op = list.length ? rand(6) : 0;
    if (op === 0) apply(s, 'item.add', { threadId: 't1', item: { id: `it_${next++}`, kind: 'agent', ...(rand(5) ? {} : { reactions: some() }) } });
    else if (op === 1 || op === 2) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { reactions: some() } });
    else if (op === 3) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { status: `s${k}` } });
    else if (op === 4)
      apply(s, 'item.move', {
        threadId: 't1',
        id: pick,
        stub: { id: `st_${next++}`, kind: 'moved', itemId: pick },
        patch: rand(2) ? { reactions: some() } : {},
      });
    else s.items.t1 = [...list]; // a load: a new list, and its own index
    if (rand(2)) check();
  }
  check();
}

test('#2113: the items with reactions through the index equal a filter of the thread, after adds, patches, moves and loads', () => {
  for (let seed = 1; seed <= 300; seed++) stream(seed, 80);
});

test('#2113: a reaction patched onto an item the index already passed is found', () => {
  const s = emptyState();
  for (let i = 0; i < 5; i++) apply(s, 'item.add', { threadId: 't1', item: { id: `it_${i}`, kind: 'user' } });
  assert.deepEqual(markedItemsOf(s.items.t1, 'reacted'), []);
  apply(s, 'item.patch', { threadId: 't1', id: 'it_1', patch: { reactions: [{ emoji: '👍', at: 1 }] } });
  assert.deepEqual(
    markedItemsOf(s.items.t1, 'reacted').map((x) => x.id),
    ['it_1'],
  );
});

/** A store whose thread t1 has n items and one reacted to, behind a Proxy counting element reads. */
function countedStore(/** @type {number} */ n) {
  const store = new Store(null);
  for (let i = 0; i < n; i++) store.emit('item.add', { threadId: 't1', item: { id: `it_${i}`, kind: 'user', text: 'earlier', at: i } });
  store.emit('item.patch', { threadId: 't1', id: 'it_3', patch: { reactions: [{ emoji: '👍', at: n + 5 }] } });
  const reads = { n: 0 };
  store.state.items.t1 = new Proxy(store.state.items.t1, {
    get(list, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads.n++;
      return Reflect.get(list, key);
    },
  });
  return { store, reads };
}

for (const n of [1000, 10000])
  test(`#2113 a turn’s start reads the items with reactions, not the thread’s ${n}: reactionLines`, () => {
    const { store, reads } = countedStore(n);
    let told = null;
    const memory = /** @type {any} */ ({ store, sessions: { update: (/** @type {string} */ _id, /** @type {any} */ p) => (told = p) } });
    const se = { id: 'se_1', startedAt: 0 };
    reactionLines(memory, se, 't1'); // the first read after a load indexes the list once
    reads.n = 0;
    told = null;
    const lines = reactionLines(memory, { ...se, reactionsTold: undefined }, 't1');
    assert.equal(lines.length, 1, 'the person’s reaction is told');
    assert.match(lines[0], /The person reacted 👍/);
    assert.ok(told, 'what was told is kept');
    assert.ok(reads.n <= 10, `read ${reads.n} items of ${n}`);
  });
