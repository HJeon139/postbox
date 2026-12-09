// #2113: a turn's end looked for the session's progress blocks left running (stallSteps) and the turn's own blocks to
// record as published (the ledger's recordPublishes) by reading every item of the thread. Through the index of progress
// blocks still running and the turn index they read only those: the element reads of a thread of 1,000 and 10,000
// items, counted through a Proxy, don't grow with the thread.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Ledger } from '../server/ledger.mjs';
import { Store } from '../server/store.mjs';
import { stallSteps } from '../server/turn-checks.mjs';
import { markedItemsOf } from '../shared/marked-items.mjs';
import { apply, emptyState } from '../shared/state.mjs';

/** A store whose thread t1 has n earlier messages, then the turn's progress block with a step still running. */
function countedStore(/** @type {number} */ n) {
  const store = new Store(null);
  for (let i = 0; i < n; i++)
    store.emit('item.add', { threadId: 't1', item: { id: `it_${i}`, kind: 'agent', sessionId: 'se_1', turnId: `tu_old${i}`, text: 'earlier' } });
  const block = { id: 'bk_1', type: 'progress', version: 1, title: 'Plan', fallback: 'Plan', steps: [{ id: 's1', label: 'Read', state: 'running' }] };
  store.emit('item.add', { threadId: 't1', item: { id: 'it_plan', kind: 'block', sessionId: 'se_1', turnId: 'tu_now', valid: true, block } });
  const reads = { n: 0 };
  store.state.items.t1 = new Proxy(store.state.items.t1, {
    get(list, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads.n++;
      return Reflect.get(list, key);
    },
  });
  return { store, reads };
}

const turn = { id: 'tu_now', threadId: 't1', sessionId: 'se_1', work: { convId: 't1' } };

for (const n of [1000, 10000])
  test(`#2113 a turn’s end reads its blocks, not the thread’s ${n} items: stallSteps and recordPublishes`, () => {
    const { store, reads } = countedStore(n);
    store.pending.running?.('t1'); // the first read after a load indexes the list once
    store.pending.turnItems('t1', 'tu_now');
    reads.n = 0;
    const patched = [];
    const checks = /** @type {any} */ ({ store, threads: { patchItem: (/** @type {any[]} */ ...a) => patched.push(a) } });
    const problems = stallSteps(checks, turn, { id: 'se_1', jobs: [] });
    assert.equal(problems.length, 1, 'the running step is reported');
    assert.equal(patched.length, 1, 'and marked stalled');
    const added = [];
    const ledger = /** @type {any} */ ({
      store,
      add: (/** @type {string} */ _c, /** @type {any} */ e) => added.push(e),
      base: (/** @type {any} */ _t, /** @type {any} */ e) => e,
    });
    Ledger.prototype.recordPublishes.call(ledger, turn);
    assert.deepEqual(
      added.map((e) => e.itemId),
      ['it_plan'],
      'the turn’s block is recorded as published, once',
    );
    assert.ok(reads.n <= 10, `read ${reads.n} items of ${n + 1}`);
  });

/** A small seeded generator, from the high bits of an exact LCG mod 2^31 (tests/seeded-random.mjs, #2150). @param {number} seed */
function random(seed) {
  let s = seed;
  return (/** @type {number} */ m) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((s / 2 ** 31) * m);
  };
}

const progress = (/** @type {string} */ state, /** @type {string} */ type = 'progress') => ({ type, title: 'Plan', steps: [{ id: 's1', state }] });

test('#2113: the progress blocks with a step running, through their index, equal a filter of the thread', () => {
  const running = (/** @type {any} */ it) =>
    it?.kind === 'block' && it.block?.type === 'progress' && it.block.steps.some((/** @type {any} */ x) => x.state === 'running');
  for (let seed = 1; seed <= 200; seed++) {
    const s = emptyState();
    const rand = random(seed);
    let next = 0;
    for (let k = 0; k < 80; k++) {
      const list = s.items.t1 ?? [];
      const pick = list[rand(Math.max(list.length, 1))]?.id;
      const op = list.length ? rand(5) : 0;
      const block = progress(['running', 'done', 'stalled'][rand(3)], rand(4) ? 'progress' : 'choice');
      if (op === 0) apply(s, 'item.add', { threadId: 't1', item: { id: `it_${next++}`, kind: rand(3) ? 'block' : 'agent', valid: true, block } });
      else if (op === 1 || op === 2) apply(s, 'item.patch', { threadId: 't1', id: pick, patch: { block } });
      else if (op === 3) apply(s, 'item.move', { threadId: 't1', id: pick, stub: { id: `st_${next++}`, kind: 'moved', itemId: pick }, patch: {} });
      else s.items.t1 = [...list];
      if (rand(2)) assert.deepEqual(markedItemsOf(s.items.t1 ?? [], 'running'), (s.items.t1 ?? []).filter(running), `seed ${seed}`);
    }
  }
});
