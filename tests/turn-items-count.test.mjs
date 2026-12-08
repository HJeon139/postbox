// #2113: a turn's end found the turn's own items by filtering every item of its thread. Through the turn index
// (store.pending.turnItems) it reads only the turn's own: the element reads of a thread of 1,000 and 10,000 items,
// counted through a Proxy, don't grow with the thread.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syntaxCheck } from '../server/diagram-check.mjs';
import { Store } from '../server/store.mjs';
import { workLine } from '../server/turn-end-work.mjs';

/** A store whose thread t1 has n items of older turns, then the turn's reply, behind a Proxy counting element reads. */
function countedStore(/** @type {number} */ n) {
  const store = new Store(null);
  for (let i = 0; i < n; i++) store.emit('item.add', { threadId: 't1', item: { id: `it_${i}`, kind: 'agent', turnId: `tu_old${i}`, text: 'earlier' } });
  store.emit('item.add', { threadId: 't1', item: { id: 'it_reply', kind: 'agent', turnId: 'tu_now', text: 'Done.' } });
  const reads = { n: 0 };
  store.state.items.t1 = new Proxy(store.state.items.t1, {
    get(list, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads.n++;
      return Reflect.get(list, key);
    },
  });
  return { store, reads };
}

const turn = { id: 'tu_now', threadId: 't1', sessionId: 'se_1' };

for (const n of [1000, 10000])
  test(`#2113 a turn’s end reads its own items, not the thread’s ${n}: syntaxCheck and workLine`, async () => {
    const { store, reads } = countedStore(n);
    store.pending.turnItems?.('t1', 'tu_now'); // the first read after a load indexes the list once (none on main)
    reads.n = 0;
    await syntaxCheck({ store, running: { closing: false } }, turn, new Set());
    let patched = null;
    workLine({ store, ledger: { entries: () => [] }, threads: { patchItem: (...a) => (patched = a) } }, { ...turn, work: null });
    assert.equal(patched, null, 'no work, no line');
    assert.ok(reads.n <= 10, `read ${reads.n} items of ${n + 1}`);
  });
