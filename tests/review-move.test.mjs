// A review’s threads moved from its item to its journal (#2217, designs/review-cases.md, sheet 7): the same review before
// and after, whatever state its threads are in, after a restart too; with its first change, and by the pass after start.

import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { test } from 'node:test';
import { AdapterRegistry } from '../server/adapters/adapter.mjs';
import { moveReviews } from '../server/review-pass.mjs';
import { wholeReview } from '../server/review-whole.mjs';
import { Runtime } from '../server/runtime.mjs';
import { Store } from '../server/store.mjs';
import { reviewItem } from './review-item.mjs';
import { madeReview } from './review-made.mjs';
import { random } from './review-true-lines.mjs';
import { tempDir } from './temp-dirs.mjs';

const said = (/** @type {string[]} */ log) => (/** @type {string} */ line) => void log.push(line);
/** A Postbox on a folder, with no backend. @param {string} dir @param {any} [options] */
async function postbox(dir, options = {}) {
  const store = await new Store(dir, options).load();
  const rt = new Runtime({ store, adapters: new AdapterRegistry(), config: { origin: 'http://127.0.0.1:1', imageOrigins: [], lintSettleMs: 0 } });
  return { store, rt };
}
/** A room with these reviews as an older Postbox kept them. @param {any[]} items */
async function oldRoom(items) {
  const dir = tempDir('pb-review-move-');
  const { store, rt } = await postbox(dir);
  store.emit('project', { id: 'p', name: 'P', folder: '/tmp' });
  store.emit('thread', { id: 'th', projectId: 'p', title: 'T', members: [], queue: [] });
  for (const item of items) store.emit('item.add', { threadId: 'th', item });
  await store.flush();
  return { dir, store, rt };
}
/** What a review is, in either shape. @param {any} it */
const asRead = ({ block, past, reviews }) => ({ threads: block.threads, past: past?.map((/** @type {any} */ p) => [p.revision, p.threads]), reviews });

test('7.1 random reviews are the same once moved, and after a restart, and nothing of them is left in the item', async () => {
  const items = Array.from({ length: 40 }, (_v, i) => ({ ...madeReview(random(i + 1), i === 3 ? 700 : random(i + 1)(30)), id: `it_${i}` }));
  const was = structuredClone(items);
  let room = await oldRoom(items);
  await moveReviews(room.rt, () => assert.fail('one couldn’t be moved'));
  for (const restarted of [false, true]) {
    if (restarted) {
      await room.store.close();
      room = { dir: room.dir, ...(await postbox(room.dir)) };
    }
    for (const before of was) {
      const now = room.store.item('th', before.id);
      assert.equal(Boolean(now.review), before.block.threads.length > 0, 'one with no thread has nothing to move');
      if (!now.review) continue;
      assert.equal(now.block.threads, undefined);
      assert.ok(now.past.every((/** @type {any} */ p) => p.threads === undefined));
      const asInline = { ...before, past: before.past.map((/** @type {any} */ p) => ({ ...p, threads: p.threads })) };
      assert.deepEqual(asRead(reviewItem(room.rt, 'th', now)), asRead(asInline), before.id);
      assert.deepEqual((await wholeReview(room.rt.apps.reviews, 'th', before.id)).block.threads, before.block.threads, before.id);
    }
  }
  await room.store.close();
});

test('7.1 a review moves with its first change, in one event, and a change refused leaves it as it was', async () => {
  const { store, rt } = await oldRoom([{ ...madeReview(random(5), 12), id: 'it' }]);
  const before = structuredClone(store.item('th', 'it'));
  /** @type {any[]} */
  const events = [];
  store.subscribe((/** @type {any} */ e) => events.push(e));
  await assert.rejects(rt.act('th', 'it', '@status', { threadId: 'nope', status: 'open' }), /isn’t a thread on this review/);
  assert.deepEqual([store.item('th', 'it'), events], [before, []]);
  const open = before.block.threads.find((/** @type {any} */ t) => t.status === 'open');
  await rt.act('th', 'it', '@status', { threadId: open.id, status: 'resolved' });
  const patches = events.filter((e) => e.type === 'item.patch');
  assert.equal(patches.length, 1);
  assert.deepEqual(
    [patches[0].data.journal.from, patches[0].data.journal.threads.map((/** @type {any} */ t) => [t.id, t.status])],
    [null, [[open.id, 'resolved']]],
  );
  const now = reviewItem(rt, 'th', store.item('th', 'it')).block.threads;
  assert.deepEqual(
    now,
    before.block.threads.map((/** @type {any} */ t) => (t.id === open.id ? { ...t, status: 'resolved' } : t)),
  );
  await store.close();
});

test('7.34 a review whose file can’t be written stays as it was, is said in the log, and the pass goes on to the next', async () => {
  const items = ['a', 'b'].map((id) => ({ ...madeReview(random(7), 6), id }));
  const { dir, store } = await oldRoom(items);
  await store.close();
  let full = true;
  const io = {
    ...fs,
    open: (/** @type {string} */ path, /** @type {any[]} */ ...rest) =>
      full && path.endsWith('a.jsonl') ? Promise.reject(Object.assign(new Error('no space left'), { code: 'ENOSPC' })) : fs.open(path, ...rest),
  };
  const now = await postbox(dir, { io });
  /** @type {string[]} */
  const log = [];
  await moveReviews(now.rt, said(log));
  assert.deepEqual(
    ['a', 'b'].map((id) => Boolean(now.store.item('th', id).review)),
    [false, true],
  );
  assert.equal(log.length, 1);
  assert.match(log[0], /couldn’t move the comments of review a to their own file, so they stay as they were until its next change: .*ENOSPC/);
  full = false;
  await moveReviews(now.rt, said(log));
  assert.deepEqual([Boolean(now.store.item('th', 'a').review), log.length], [true, 1]);
  await now.store.close();
});

test('7.34 the pass keeps none of what it moved in memory: the next use of a review reads its file', async () => {
  const { dir, store } = await oldRoom(['a', 'b'].map((id) => ({ ...madeReview(random(11), 6), id })));
  await store.close();
  /** @type {string[]} */
  const opened = [];
  const open = (/** @type {string} */ path, /** @type {any[]} */ ...rest) => {
    opened.push(path);
    return fs.open(path, ...rest);
  };
  const io = { ...fs, open };
  const now = await postbox(dir, { io });
  await moveReviews(now.rt, assert.fail);
  opened.length = 0;
  for (const id of ['a', 'b', 'b']) await now.rt.apps.reviews.read('th', id, async () => {});
  assert.deepEqual(
    opened.map((path) => path.split('/').at(-1)),
    ['a.jsonl', 'b.jsonl'],
  );
  await now.store.close();
});

test('7.34 the pass stops once Postbox is stopping, after the review it’s on', async () => {
  const items = ['a', 'b', 'c'].map((id) => ({ ...madeReview(random(9), 6), id }));
  const { threads } = structuredClone(items[0].block);
  const { dir, store, rt } = await oldRoom(items);
  const pass = moveReviews(rt, () => assert.fail('nothing failed'));
  await rt.apps.reviews.settled();
  await store.close();
  await pass;
  const again = await postbox(dir);
  const moved = () => ['a', 'b', 'c'].map((id) => Boolean(again.store.item('th', id).review));
  assert.equal(moved()[0], true);
  await moveReviews(again.rt);
  assert.deepEqual(moved(), [true, true, true]);
  for (const id of ['a', 'b', 'c']) assert.deepEqual(reviewItem(again.rt, 'th', again.store.item('th', id)).block.threads, threads);
  await again.store.close();
});
