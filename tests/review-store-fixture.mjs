// Shared by the review store’s tests (designs/review-cases.md, sheet 5): a review in a conversation on a real Store, and
// everything its pages say of it, read through them to the last.

import * as io from 'node:fs/promises';
import { join } from 'node:path';
import { finishedThreads, openThreads, threadComments } from '../server/review-pages.mjs';
import { ReviewStore } from '../server/review-store.mjs';
import { Store } from '../server/store.mjs';
import { disk, handleWith } from './store-jsonl-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

export const AT = /** @type {const} */ (['th', 'it']);
export const journalIn = (/** @type {string} */ dir) => join(dir, 'reviews', AT[0], `${AT[1]}.jsonl`);

/** A store with a conversation and a review in it. @param {string} dir @param {any} [options] */
export async function room(dir = tempDir('pb-review-store-'), options = {}) {
  const store = await new Store(dir, options).load();
  store.emit('project', { id: 'p', name: 'P', folder: '/tmp' });
  store.emit('thread', { id: 'th', projectId: 'p', title: 'T', members: [] });
  for (const id of ['it', 'other']) store.emit('item.add', { threadId: 'th', item: { id, kind: 'block', v: 0 } });
  await store.flush();
  return { dir, store, reviews: new ReviewStore(store) };
}

/** @param {string} t @param {string} x @param {any} [more] @returns {any} */
export const starts = (t, x, more) => ({ k: 'c', t, a: '@critic', x, p: { line: 1 }, on: 1, ...more });
/** @param {string} t @param {string} x @param {any} [more] @returns {any} */
export const replies = (t, x, more) => ({ k: 'c', t, a: '@author', x, ...more });
/** @param {ReviewStore} reviews @param {any[]} lines */
export const add = (reviews, ...lines) => reviews.change(...AT, () => ({ lines }));

/** Every entry of a list of pages. @param {ReviewStore} reviews @param {(index: any, cursor: any) => import('../server/review-pages.mjs').Found} find */
export async function walk(reviews, find) {
  const entries = [];
  for (let next; next !== null; ) {
    const at = next;
    const page = await reviews.page(...AT, (index) => find(index, at));
    entries.push(...page.entries);
    next = page.next;
  }
  return entries;
}

/** The review as its pages have it, each thread with every comment’s words, oldest first. @param {ReviewStore} reviews @param {number} [revisions] */
export async function everything(reviews, revisions = 1) {
  const whole = async (/** @type {any[]} */ threads) => {
    for (const t of threads) t.comments = (await walk(reviews, (ix, before) => threadComments(ix, t.id, { before }))).reverse().map((c) => c.text);
    return threads;
  };
  const open = await whole(await walk(reviews, (ix, before) => openThreads(ix, { before })));
  const finished = [];
  for (let r = 1; r <= revisions; r++) finished.push(await whole(await walk(reviews, (ix, before) => finishedThreads(ix, r, { before }))));
  return { open, finished };
}
/** What was lost of a review. @param {ReviewStore} reviews */
export async function lost(reviews) {
  let n = 0;
  await reviews.page(...AT, (index) => {
    n = index.lost;
    return { entries: [], next: null };
  });
  return n;
}

/** The words of the review’s open threads, newest first. @param {ReviewStore} reviews */
export const words = async (reviews) => (await everything(reviews)).open.map((t) => t.comments);
/** Opens the folder again, as a restart does. @param {{ store: Store, dir: string }} r */
export async function again({ store, dir }) {
  await store.close();
  const next = await new Store(dir).load();
  return { dir, store: next, reviews: new ReviewStore(next) };
}
/** A disk whose journal handles answer to faults.write, which may throw or wait before the real write. */
export const journalDisk = (/** @type {{ write?: (handle: any, args: any[]) => Promise<any>, read?: (...args: any[]) => any }} */ faults) =>
  disk({
    async open(/** @type {string} */ path, /** @type {any} */ flags, /** @type {any} */ mode) {
      const handle = await io.open(path, flags, mode);
      if (!path.includes('reviews')) return handle;
      return handleWith(handle, {
        write: (/** @type {any[]} */ ...args) => (faults.write ? faults.write(handle, args) : /** @type {any} */ (handle).write(...args)),
        read: async (/** @type {any[]} */ ...args) => {
          await faults.read?.(...args);
          return /** @type {any} */ (handle).read(...args);
        },
      });
    },
  });
