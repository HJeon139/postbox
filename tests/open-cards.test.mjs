// #2113: the cards that may wait for the person found through an index of the items that can be cards
// (designs/508/2113-open-cards.md, its invariants C1 to C4), so nextNeed, keptTurns and heldFor don't read every item
// of the agent's threads at a turn's start and end.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptTurns, nextNeed } from '../server/card-needs.mjs';
import { Store } from '../server/store.mjs';
import { heldFor } from '../server/wake-cards.mjs';
import { markedItemsOf } from '../shared/marked-items.mjs';
import { apply, emptyState } from '../shared/state.mjs';

/** Whether needOf can make a need of the item, for some session and turns: the cards' test, written out again. */
const isCard = (/** @type {any} */ it) =>
  ['hop', 'permission', 'block', 'toolask', 'viewask'].includes(it?.kind) || (it?.kind === 'agent' && (it.status === 'failed' || it.asks != null));

/**
 * A small seeded generator. From the high bits: the low bits of this generator repeat with a short period, so `% m`
 * of small powers of two came out correlated, and some streams never patched asks onto a reply. @param {number} seed
 */
function random(seed) {
  let s = seed;
  return (/** @type {number} */ m) => {
    s = (s * 1103515245 + 12345) % 2 ** 31;
    return Math.floor((s / 2 ** 31) * m);
  };
}

const KINDS = ['user', 'agent', 'agent', 'agent', 'system', 'hop', 'permission', 'block', 'toolask', 'viewask', 'denial'];
const TURNS = ['tu_a', 'tu_b', 'tu_c'];
const SESSIONS = ['se_1', 'se_2'];

/** A random item: any kind, and a reply that may be added failed or asking, with asks empty too. */
function item(/** @type {(m: number) => number} */ rand, /** @type {string} */ id, /** @type {number} */ at) {
  const kind = KINDS[rand(KINDS.length)];
  const sessionId = SESSIONS[rand(2)];
  const turnId = TURNS[rand(TURNS.length)];
  // Coarse times, so cards of one rank often tie, and the order nextNeed reads them in decides (challengerWins).
  const base = { id, kind, at: Math.floor(at / 20), sessionId, turnId };
  if (kind === 'agent') return { ...base, status: ['done', 'done', 'failed'][rand(3)], ...(rand(4) ? {} : { asks: rand(2) ? [] : ['pe_1'] }) };
  if (kind === 'hop')
    return { ...base, fromSessionId: sessionId, to: 'beta', status: rand(2) ? 'open' : 'declined', held: [{ to: SESSIONS[rand(2)], from: 'beta', text: id }] };
  if (kind === 'block') return { ...base, valid: true, answered: rand(3) === 0, block: { type: ['choice', 'form', 'progress', 'app'][rand(4)], title: 'B' } };
  return { ...base, status: rand(2) ? 'open' : 'done', summary: 'run ls', label: 'Shell' };
}

/** A random patch: status (to failed and back), asks (set, empty, cleared), or another field. */
function patch(/** @type {(m: number) => number} */ rand, /** @type {number} */ k) {
  return [
    { status: 'failed' },
    { status: 'done' },
    { status: 'open' },
    { asks: ['pe_1'] },
    { asks: [] },
    { asks: null },
    { answered: true },
    { text: `t${k}` },
  ][rand(8)];
}

/**
 * C1's stream on one thread: adds of every kind, patches of status, asks and other fields, moves, and loads (a copy of
 * the list). Read and checked against the filter after about half the events, so some patches land on positions the
 * index hasn't reached yet, and some lower than others already marked.
 * @param {number} seed @param {number} steps
 */
function stream(seed, steps) {
  const s = emptyState();
  const rand = random(seed);
  let next = 0;
  const check = () => {
    const list = s.items.t1 ?? [];
    assert.deepEqual(markedItemsOf(list, 'cards'), list.filter(isCard), `seed ${seed}`);
  };
  for (let k = 0; k < steps; k++) {
    const list = s.items.t1 ?? [];
    const pick = list[rand(Math.max(list.length, 1))]?.id;
    const op = list.length ? rand(6) : 0;
    if (op === 0) apply(s, 'item.add', { threadId: 't1', item: item(rand, `it_${next++}`, k) });
    else if (op === 1 || op === 2) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: patch(rand, k) });
    else if (op === 3) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { text: `t${k}` } });
    else if (op === 4)
      apply(s, 'item.move', { threadId: 't1', id: pick, stub: { id: `st_${next++}`, kind: 'moved', itemId: pick }, patch: rand(2) ? patch(rand, k) : {} });
    else s.items.t1 = [...list]; // a load: a new list, and its own index
    if (rand(2)) check();
  }
  check();
}

test('#2113 C1: the cards through the index equal a filter of the thread, after adds, patches, moves and loads', () => {
  for (let seed = 1; seed <= 300; seed++) stream(seed, 80);
});

/**
 * A runtime's parts that nextNeed, keptTurns and heldFor read, over a real store: a room t1, a topic thread t2 off it,
 * and an unrelated thread t3. With `walk`, C2's reference: the pending cards are every item of the thread, as nextNeed
 * and keptTurns read before the index, and the published items are a new copy at each read, so heldFor's index is
 * built from nothing each time, which is a walk of the whole list. @param {Store} store @param {boolean} walk
 */
function runtime(store, walk) {
  const pending = walk ? new Proxy(store.pending, { get: (p, k) => (k === 'cards' ? p.items : Reflect.get(p, k)) }) : store.pending;
  const copied = (/** @type {Store} */ st, /** @type {string | symbol} */ k) => {
    if (k === 'pending') return pending;
    if (k === 'items') return (/** @type {string} */ t) => [...st.items(t)];
    return Reflect.get(st, k);
  };
  return /** @type {any} */ ({
    store: walk ? new Proxy(store, { get: copied }) : store,
    sessions: { awayFrom: (/** @type {any} */ se, /** @type {string} */ threadId) => (threadId !== se.threadId ? { threadId } : {}) },
    permissionWaits: new Map(),
    turns: new Map(),
    threads: { lineage: (/** @type {string} */ id) => (id === 't2' ? ['t2', 't1'] : [id]) },
  });
}

/** A random room over three threads, and the sessions whose needs are read. @param {number} seed */
function room(seed) {
  const rand = random(seed);
  const store = new Store(null);
  store.emit('thread', { id: 't1', kind: 'room', members: SESSIONS });
  store.emit('thread', { id: 't2', kind: 'topic', parentId: 't1', title: 'T' });
  store.emit('thread', { id: 't3', kind: 'room', members: [] });
  let next = 0;
  for (let k = 0; k < 120; k++) {
    const threadId = ['t1', 't1', 't2', 't3'][rand(4)];
    const list = store.items(threadId);
    if (list.length && rand(3) === 0) store.emit('item.patch', { threadId, id: list[rand(list.length)].id, patch: patch(rand, k) });
    else store.emit('item.add', { threadId, item: item(rand, `it_${next++}`, k) });
  }
  const sessions = SESSIONS.map((id) => ({
    id,
    threadId: 't1',
    handle: id,
    lastTurnId: TURNS[rand(TURNS.length)],
    keptTurnIds: rand(2) ? [TURNS[rand(TURNS.length)]] : [],
    keptId: rand(3) ? null : store.items('t1')[rand(store.items('t1').length)]?.id,
    stoppedTurnId: rand(4) ? null : TURNS[rand(TURNS.length)],
  }));
  return { store, sessions, rand };
}

test('#2113 C2: nextNeed, keptTurns and heldFor answer through the index as by reading every item', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const { store, sessions, rand } = room(seed);
    const [indexed, walked] = [runtime(store, false), runtime(store, true)];
    for (const rt of [indexed, walked])
      for (const it of store.items('t1')) if (it.kind === 'permission' && rand(2)) rt.permissionWaits.set(it.id, { question: rand(2) === 0 });
    walked.permissionWaits = indexed.permissionWaits;
    for (const se of sessions) {
      const turnIds = rand(2) ? undefined : [TURNS[rand(TURNS.length)]];
      const keep = rand(2) ? undefined : (store.items('t2')[0]?.id ?? null);
      const o = { ...(turnIds ? { turnIds } : {}), ...(keep !== undefined ? { keep } : {}) };
      assert.deepEqual(nextNeed(indexed, se, o), nextNeed(walked, se, o), `seed ${seed}, ${se.id}: nextNeed`);
      assert.deepEqual(keptTurns(indexed, se), keptTurns(walked, se), `seed ${seed}, ${se.id}: keptTurns`);
      for (const at of ['t1', 't2'])
        assert.deepEqual(heldFor(indexed, { ...se, threadId: at }), heldFor(walked, { ...se, threadId: at }), `seed ${seed}: heldFor`);
    }
  }
});

/** A store whose room t1 has n items and a few cards, behind a Proxy counting element reads. */
function countedStore(/** @type {number} */ n) {
  const store = new Store(null);
  store.emit('thread', { id: 't1', kind: 'room', members: ['se_1'] });
  for (let i = 0; i < n; i++)
    store.emit('item.add', {
      threadId: 't1',
      item: { id: `it_${i}`, kind: i % 2 ? 'user' : 'agent', sessionId: 'se_1', turnId: `tu_${i}`, status: 'done', text: 'earlier', at: i },
    });
  store.emit('item.add', { threadId: 't1', item: { id: 'it_hop', kind: 'hop', fromSessionId: 'se_1', to: 'beta', status: 'open', held: [], at: n } });
  store.emit('item.patch', { threadId: 't1', id: 'it_4', patch: { status: 'failed' } });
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
  test(`#2113 the cards are found by reading them, not the room’s ${n} items: nextNeed, keptTurns, heldFor`, () => {
    const { store, reads } = countedStore(n);
    const rt = runtime(store, false);
    const se = { id: 'se_1', threadId: 't1', handle: 'alpha', lastTurnId: 'tu_4', keptTurnIds: [] };
    store.pending.cards?.('t1'); // the first read after a load marks the list once (none before the index)
    markedItemsOf(store.items('t1'), 'cards');
    reads.n = 0;
    assert.equal(nextNeed(rt, se)?.kind, 'failed', 'the failed reply of the last turn is the need');
    assert.deepEqual(keptTurns(rt, se), ['tu_4'], 'the last turn still asks');
    assert.deepEqual(heldFor(rt, se), [], 'no message is held for it');
    assert.ok(reads.n <= 20, `read ${reads.n} items of ${n + 1}`);
  });
