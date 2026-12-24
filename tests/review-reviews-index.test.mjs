// #2581: every turn start reads a conversation’s reviews (server/review-required.mjs, reviewsIn) for the pictures it
// owes, and that read went through every item of each thread. Through an index of the reviews (shared/marked-items.mjs,
// reviews), it reads only them, and still finds one added, patched or moved.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewsIn } from '../server/review-required.mjs';
import { Store } from '../server/store.mjs';

const review = (/** @type {string} */ id) => ({ id, kind: 'block', block: { id: `b_${id}`, type: 'review', format: 'markdown', content: 'x' } });

/** A store whose thread t1 has n items, a few of them reviews, behind a Proxy counting element reads. @param {number} n */
function countedStore(n) {
  const store = new Store(null);
  for (let i = 0; i < n; i++)
    store.emit('item.add', { threadId: 't1', item: i % 1000 === 7 ? review(`it_${i}`) : { id: `it_${i}`, kind: 'user', text: 'earlier', at: i } });
  const reads = { n: 0 };
  store.state.items.t1 = new Proxy(store.state.items.t1, {
    get(list, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads.n++;
      return Reflect.get(list, key);
    },
  });
  const rt = /** @type {any} */ ({ store, threads: { conversationThreads: () => ['t1'] } });
  return { store, reads, rt };
}

const ids = (/** @type {any} */ rt) => reviewsIn(rt, 't1').map(({ it }) => it.id);

test('#2581 a turn start reads a conversation’s reviews, not its 10000 items: reviewsIn', () => {
  const { reads, rt } = countedStore(10000);
  const all = ids(rt); // the first read after a load indexes the list once
  assert.equal(all.length, 10);
  reads.n = 0;
  assert.deepEqual(ids(rt), all);
  assert.ok(reads.n <= 20, `read ${reads.n} items of 10000`);
});

test('#2581 the reviews index finds a review added or patched in, and one moved at its new place, not its stub’s', () => {
  const { store, rt } = countedStore(50);
  assert.deepEqual(ids(rt), ['it_7']);
  store.emit('item.add', { threadId: 't1', item: review('it_new') });
  assert.deepEqual(ids(rt), ['it_7', 'it_new']);
  store.emit('item.patch', { threadId: 't1', id: 'it_3', patch: { kind: 'block', block: review('it_3').block } });
  assert.deepEqual(ids(rt), ['it_3', 'it_7', 'it_new'], 'a patch of block marks it');
  store.emit('item.move', { threadId: 't1', id: 'it_7', stub: { id: 'st_1', kind: 'moved', itemId: 'it_7' }, patch: {} });
  assert.deepEqual(ids(rt), ['it_3', 'it_new', 'it_7'], 'its stub leaves the index, and it comes at the end');
});
