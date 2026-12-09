// #2113: the cards that can still wait for the person, found through an index of them (designs/508/2113-open-cards.md,
// its invariants C1 to C4), so nextNeed, keptTurns and heldFor don't read every item of the agent's threads at a turn's
// start and end.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keptTurns, nextNeed, releaseNeed } from '../server/card-needs.mjs';
import { Store } from '../server/store.mjs';
import { heldFor } from '../server/wake-cards.mjs';
import { markedItemsOf } from '../shared/marked-items.mjs';
import { apply, emptyState } from '../shared/state.mjs';
import { heldStore } from './stop-reply-fixture.mjs';

const ASKING = ['choice', 'form', 'confirm', 'review'];

/** Whether a card can still wait, so needOf can make a need of it for some session and turns: the test written out again. */
function isCard(/** @type {any} */ it) {
  if (['hop', 'permission', 'toolask', 'viewask'].includes(it?.kind)) return it.status === 'open';
  if (it?.kind === 'block') return !it.answered && (ASKING.includes(it.block?.type) || it.question === true);
  return it?.kind === 'agent' && ((it.status === 'failed' && !it.dismissed) || (it.asks != null && !it.asksSeen));
}

/** A small seeded generator, from the high bits of an exact LCG mod 2^31 (tests/seeded-random.mjs, #2150). @param {number} seed */
function random(seed) {
  let s = seed;
  return (/** @type {number} */ m) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((s / 2 ** 31) * m);
  };
}

const KINDS = ['user', 'agent', 'agent', 'agent', 'system', 'hop', 'permission', 'block', 'toolask', 'viewask', 'denial'];
const TURNS = ['tu_a', 'tu_b', 'tu_c'];
const SESSIONS = ['se_1', 'se_2'];
const BLOCKS = ['choice', 'form', 'confirm', 'review', 'progress', 'app', 'card'];

/** A random item: any kind; a block of an asking type or not, or AskUserQuestion's; a reply that may be added failed or asking. */
function item(/** @type {(m: number) => number} */ rand, /** @type {string} */ id, /** @type {number} */ at) {
  const kind = KINDS[rand(KINDS.length)];
  const sessionId = SESSIONS[rand(2)];
  const turnId = TURNS[rand(TURNS.length)];
  // Coarse times, so cards of one rank often tie, and the order nextNeed reads them in decides (challengerWins).
  const base = { id, kind, at: Math.floor(at / 20), sessionId, turnId };
  if (kind === 'agent') return { ...base, status: ['done', 'done', 'failed'][rand(3)], ...(rand(4) ? {} : { asks: rand(2) ? [] : ['pe_1'] }) };
  if (kind === 'hop')
    return { ...base, fromSessionId: sessionId, to: 'beta', status: rand(2) ? 'open' : 'declined', held: [{ to: SESSIONS[rand(2)], from: 'beta', text: id }] };
  if (kind === 'block')
    return { ...base, valid: true, answered: rand(3) === 0, ...(rand(4) ? {} : { question: true }), block: { type: BLOCKS[rand(BLOCKS.length)], title: 'B' } };
  return { ...base, status: rand(2) ? 'open' : 'done', summary: 'run ls', label: 'Shell' };
}

/** A random patch of a field a card's test reads (status, answered, block, question, dismissed, asks, asksSeen), or another. */
function patch(/** @type {(m: number) => number} */ rand, /** @type {number} */ k) {
  const all = [
    { status: 'failed' },
    { status: 'done' },
    { status: 'open' },
    { answered: true },
    { answered: false },
    { block: { type: BLOCKS[rand(BLOCKS.length)], title: 'B' } },
    { question: true },
    { dismissed: true },
    { asks: ['pe_1'] },
    { asks: [] },
    { asks: null },
    { asksSeen: true },
    { asksSeen: false },
    { text: `t${k}` },
  ];
  return all[rand(all.length)];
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

/** The sessions whose needs C2 reads, with random turns, kept turns, kept blocks and stopped turns. */
function sessionsOf(/** @type {(m: number) => number} */ rand, /** @type {Store} */ store) {
  return SESSIONS.map((id) => ({
    id,
    threadId: 't1',
    handle: id,
    lastTurnId: TURNS[rand(TURNS.length)],
    keptTurnIds: rand(2) ? [TURNS[rand(TURNS.length)]] : [],
    keptId: rand(3) ? null : store.items('t1')[rand(Math.max(store.items('t1').length, 1))]?.id,
    stoppedTurnId: rand(4) ? null : TURNS[rand(TURNS.length)],
  }));
}

/** nextNeed, keptTurns and heldFor, read through the index and by every item, give the same answers now. */
function sameAnswers(/** @type {Store} */ store, /** @type {(m: number) => number} */ rand, /** @type {string} */ where) {
  const [indexed, walked] = [runtime(store, false), runtime(store, true)];
  for (const it of store.items('t1')) if (it.kind === 'permission' && rand(2)) indexed.permissionWaits.set(it.id, { question: rand(2) === 0 });
  walked.permissionWaits = indexed.permissionWaits;
  for (const se of sessionsOf(rand, store)) {
    const turnIds = rand(2) ? undefined : [TURNS[rand(TURNS.length)]];
    const keep = rand(2) ? undefined : (store.items('t2')[0]?.id ?? null);
    const o = { ...(turnIds ? { turnIds } : {}), ...(keep !== undefined ? { keep } : {}) };
    assert.deepEqual(nextNeed(indexed, se, o), nextNeed(walked, se, o), `${where}, ${se.id}: nextNeed`);
    assert.deepEqual(keptTurns(indexed, se), keptTurns(walked, se), `${where}, ${se.id}: keptTurns`);
    for (const at of ['t1', 't2']) assert.deepEqual(heldFor(indexed, { ...se, threadId: at }), heldFor(walked, { ...se, threadId: at }), `${where}: heldFor`);
  }
}

test('#2113 C2: nextNeed, keptTurns and heldFor answer through the index as by reading every item, read as the room grows', () => {
  for (let seed = 1; seed <= 300; seed++) {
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
      // Read between writes, so later patches land on positions the index already holds or let go of (the patch hook).
      if (k % 10 === 9) sameAnswers(store, rand, `seed ${seed}, event ${k}`);
    }
    sameAnswers(store, rand, `seed ${seed}, at the end`);
  }
});

test('#2113 C3: reading the cards leaves the state as it was', () => {
  const s = emptyState();
  apply(s, 'item.add', { threadId: 't1', item: { id: 'it_1', kind: 'hop', status: 'open' } });
  apply(s, 'item.add', { threadId: 't1', item: { id: 'it_2', kind: 'user', text: 'Go' } });
  const before = JSON.stringify(s);
  assert.deepEqual(
    markedItemsOf(s.items.t1, 'cards').map((x) => x.id),
    ['it_1'],
  );
  assert.equal(JSON.stringify(s), before, 'unchanged by a read');
  apply(s, 'item.patch', { threadId: 't1', id: 'it_1', patch: { status: 'declined' } });
  assert.deepEqual(markedItemsOf(s.items.t1, 'cards'), [], 'a card closed is let go');
  apply(s, 'item.patch', { threadId: 't1', id: 'it_1', patch: { status: 'open' } });
  assert.deepEqual(
    markedItemsOf(s.items.t1, 'cards').map((x) => x.id),
    ['it_1'],
    'and found again once it opens again',
  );
});

test('#2113 C1 in a held view: the cards as written, with a commit held', async () => {
  const h = await heldStore();
  const store = h.store;
  store.emit('item.add', { threadId: 't1', item: { id: 'it_1', kind: 'hop', status: 'open' } });
  store.emit('item.add', { threadId: 't1', item: { id: 'it_2', kind: 'agent', status: 'done' } });
  store.emit('item.add', { threadId: 't1', item: { id: 'it_3', kind: 'block', valid: true, answered: false, block: { type: 'app' } } });
  await store.flush();
  const ids = () => store.pending.cards('t1').map((/** @type {any} */ x) => x.id);
  assert.deepEqual(ids(), ['it_1']);
  h.hold();
  const commit = store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await h.atSync;
  store.emit('item.patch', { threadId: 't1', id: 'it_1', patch: { status: 'declined' } });
  store.emit('item.patch', { threadId: 't1', id: 'it_2', patch: { status: 'failed' } });
  store.emit('item.patch', { threadId: 't1', id: 'it_3', patch: { block: { type: 'choice' } } });
  assert.deepEqual(ids(), ['it_2', 'it_3'], 'held, as written');
  assert.deepEqual(
    ids(),
    store.pending
      .items('t1')
      .filter(isCard)
      .map((/** @type {any} */ x) => x.id),
  );
  assert.deepEqual(
    markedItemsOf(store.items('t1'), 'cards').map((x) => x.id),
    ['it_1'],
    'not yet published',
  );
  h.release();
  await commit;
  await store.flush();
  assert.deepEqual(ids(), ['it_2', 'it_3']);
});

test('#2113 heldFor reads the conversation’s open wake card from a topic thread off it', () => {
  const store = new Store(null);
  const held = [{ to: 'se_1', from: 'beta', text: 'Here is the plan.' }];
  store.emit('item.add', { threadId: 't1', item: { id: 'it_hop', kind: 'hop', fromSessionId: 'se_2', to: 'beta', status: 'open', held } });
  const lines = heldFor(runtime(store, false), { id: 'se_1', threadId: 't2', handle: 'se_1' });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /@beta’s message to you/);
});

test('#2113 releaseNeed finds the released card in the need’s own thread', () => {
  const store = new Store(null);
  store.emit('thread', { id: 't2', kind: 'topic', parentId: 't1', title: 'T' });
  const block = (/** @type {string} */ id, /** @type {boolean} */ answered) => ({
    id,
    kind: 'block',
    sessionId: 'se_1',
    turnId: 'tu_a',
    valid: true,
    answered,
    block: { type: 'choice', title: id },
  });
  store.emit('item.add', { threadId: 't2', item: block('it_released', true) });
  store.emit('item.add', { threadId: 't1', item: block('it_next', false) });
  const se = { id: 'se_1', threadId: 't1', handle: 'se_1', needs: { kind: 'block', itemId: 'it_released', threadId: 't2' } };
  /** @type {any[]} */
  const updates = [];
  const rt = runtime(store, false);
  rt.s = { sessions: { se_1: se } };
  rt.sessions.update = (/** @type {string} */ _id, /** @type {any} */ p) => updates.push(p);
  releaseNeed(rt, se, 'it_released');
  assert.equal(updates.at(-1)?.needs?.itemId, 'it_next', 'the released card’s turn is read from its own thread');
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
