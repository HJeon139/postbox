// What a review keeps on disk beside the event log (designs/review-experience.md, “Older revisions”): a folder a thread,
// reviews/<thread id>/, 0700, its files 0600. An older revision’s text is the first thing there (review-revisions.mjs).
//
// A folder goes with its thread, and only on evidence of it: an erase renames it <thread id>.erased, removes the thread,
// and removes the folder once that is on disk. A load or a Retry finishes one cut off between: the folder goes if its
// thread is gone, and gets its name back if the erase never reached the disk. Any other folder nothing names is kept,
// as a room’s asset is (server/asset-orphans.mjs).

import { closeSync, fsyncSync, mkdirSync, openSync, renameSync } from 'node:fs';
import { readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';

export const REVIEWS = 'reviews';
const ERASED = '.erased';
/** The ids Postbox gives threads and items: letters, digits, - and _, so none is a path. */
const PLAIN = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * A path in a thread’s review folder, built from ids the state holds, or null for a store kept in memory, or an id that
 * isn’t one Postbox gives. @param {any} store @param {string} threadId @param {string} name  an item’s id, and what it is
 * @returns {string | null}
 */
export function reviewFolder(store, threadId, name) {
  if (!store.dir || !PLAIN.test(threadId) || !PLAIN.test(name.replace(/\.[a-z]+$/, ''))) return null;
  return join(store.dir, REVIEWS, threadId, name);
}

/** Syncs a folder, so a name made in it is durable. A platform that can’t says so with one of these codes. @param {string} folder */
export function syncFolder(folder) {
  const fd = openSync(folder, 'r');
  try {
    fsyncSync(fd);
  } catch (e) {
    if (!['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR'].includes(/** @type {any} */ (e).code)) throw e;
  } finally {
    closeSync(fd);
  }
}

/** Makes a thread’s review folder down to this one, and the names of those it made durable. @param {string} folder */
export function madeFolder(folder) {
  const first = mkdirSync(folder, { recursive: true, mode: 0o700 });
  for (let at = folder; first && at.length >= first.length; at = join(at, '..')) syncFolder(join(at, '..'));
}

/**
 * Sets erased threads’ folders aside, before the threads are removed, and gives what removes them after: once the erase
 * is on disk. One that fails is finished at the next load or Retry (settleErased).
 * @param {any} store @param {string[]} threadIds @returns {() => Promise<void>}
 */
export function setAside(store, threadIds) {
  const aside = threadIds.flatMap((id) => {
    const folder = store.dir && PLAIN.test(id) ? join(store.dir, REVIEWS, id) : null;
    if (!folder) return [];
    try {
      renameSync(folder, folder + ERASED);
    } catch (e) {
      // It has none, as most threads don’t.
      if (/** @type {any} */ (e).code === 'ENOENT') return [];
      console.error(`Postbox couldn’t set aside a deleted conversation’s reviews: ${/** @type {Error} */ (e).message}`);
      return [folder]; // removed under its own name, once the erase is on disk
    }
    return [folder + ERASED];
  });
  // The new names are on disk before the erase is.
  if (aside.length)
    try {
      syncFolder(join(store.dir, REVIEWS));
    } catch (e) {
      console.error(`Postbox couldn’t sync its reviews folder: ${/** @type {Error} */ (e).message}`);
    }
  return async () => {
    if (!aside.length) return;
    await store.flush();
    await each(aside, (folder) => rm(folder, { recursive: true, force: true }));
  };
}

/** Does each, though one before it failed, then throws what failed, if any did. @param {string[]} names @param {(name: string) => Promise<void>} act */
async function each(names, act) {
  /** @type {string[]} */
  const failed = [];
  for (const name of names) await act(name).catch((e) => failed.push(e.message));
  if (failed.length) throw new Error(failed.join('; '));
}

/**
 * Finishes the erases a crash or a failed write cut off, at load and at each Retry, before anything is written: a
 * folder set aside goes if its thread is gone, and else gets its name back. @param {any} store
 */
export async function settleErased(store) {
  const root = join(store.dir, REVIEWS);
  const names = await readdir(root).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
  const aside = names.filter((n) => n.endsWith(ERASED));
  await each(aside, async (name) => {
    const id = name.slice(0, -ERASED.length);
    if (store.state.threads[id]) await rename(join(root, name), join(root, id));
    else await rm(join(root, name), { recursive: true, force: true });
  });
  if (aside.length) syncFolder(root);
}
