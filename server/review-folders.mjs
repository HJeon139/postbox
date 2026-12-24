// What a review keeps on disk beside the event log (designs/review-experience.md, “Older revisions”): a folder a thread,
// reviews/<thread id>/, 0700, its files 0600. An older revision’s text is the first thing there (review-revisions.mjs).
//
// A folder goes with its thread, and only on evidence of it: a delete renames it <thread id>.erased before it stops or
// removes anything, and is refused when it can’t; then it removes the thread, and the folder once that is on disk. A load
// or a Retry finishes one cut off between: the folder goes if its thread is gone, and gets its name back if the delete
// never reached the disk. Any other folder nothing names is kept, as a room’s asset is (server/asset-orphans.mjs).

import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, renameSync } from 'node:fs';
import { open, readdir, rename, rm } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { httpError } from './helpers.mjs';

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

/** The codes a platform that can’t sync a folder answers with. */
const CANT_SYNC = ['EINVAL', 'ENOTSUP', 'EPERM', 'EISDIR'];

/** Syncs a folder, so a name made in it is durable. A platform that can’t says so with one of CANT_SYNC. @param {string} folder */
export function syncFolder(folder) {
  const fd = openSync(folder, 'r');
  try {
    fsyncSync(fd);
  } catch (e) {
    if (!CANT_SYNC.includes(/** @type {any} */ (e).code)) throw e;
  } finally {
    closeSync(fd);
  }
}

/** syncFolder off the server’s thread (#2602): a write in a review’s turn waits for it, and nothing else does. @param {string} folder */
export async function syncFolderSoon(folder) {
  const handle = await open(folder, 'r');
  try {
    await handle.sync();
  } catch (e) {
    if (!CANT_SYNC.includes(/** @type {any} */ (e).code)) throw e;
  } finally {
    await handle.close();
  }
}

/**
 * Makes a thread’s review folder down to this one, and gives the folders whose names that made, to sync. One still set
 * aside, since a delete stopped halfway and couldn’t put it back, gets its name back first: a second one beside it would
 * keep either from ever being settled. In the tick it’s called in, so a delete can’t come between its check and its
 * names. @param {string} folder  a thread’s folder, or one in it @returns {string[]}
 */
export function madeFolders(folder) {
  const thread = basename(dirname(folder)) === REVIEWS ? folder : dirname(folder);
  if (!existsSync(thread) && existsSync(thread + ERASED)) renameSync(thread + ERASED, thread);
  const first = mkdirSync(folder, { recursive: true, mode: 0o700 });
  const named = [];
  for (let at = folder; first && at.length >= first.length; at = join(at, '..')) named.push(join(at, '..'));
  return named;
}

/** madeFolders, with the names it made durable before it returns. @param {string} folder  a thread’s folder, or one in it */
export function madeFolder(folder) {
  for (const named of madeFolders(folder)) syncFolder(named);
}

/**
 * Deletes these threads, with their reviews’ folders set aside first: before anything is stopped or removed, so a delete
 * that can’t take them is refused with nothing changed, and one that says it’s done leaves none behind. A delete that
 * makes several, as a project’s does, sets every folder aside before the first; the ones inside it find none to set aside.
 * @template T @param {any} store @param {string[]} threadIds  all it erases @param {string} what  what the person deletes, as the refusal names it
 * @param {() => T} act  the delete, in one tick @returns {T}
 */
export function withReviewsAside(store, threadIds, what, act) {
  const aside = setAside(store, threadIds, what);
  try {
    return act();
  } catch (e) {
    // It stopped halfway: what’s still there keeps its reviews.
    putBack(
      store,
      aside.filter((id) => store.pending.thread(id)),
    );
    throw e;
  }
}

const folderOf = (/** @type {any} */ store, /** @type {string} */ threadId) => join(store.dir, REVIEWS, threadId);

/** Sets aside the threads’ folders that are there, and gives those threads’ ids, or sets aside none and refuses. @param {any} store @param {string[]} threadIds @param {string} what */
function setAside(store, threadIds, what) {
  /** @type {string[]} */
  const aside = [];
  if (!store.dir) return aside;
  try {
    for (const id of threadIds.filter((x) => PLAIN.test(x)))
      try {
        renameSync(folderOf(store, id), folderOf(store, id) + ERASED);
        aside.push(id);
      } catch (e) {
        if (/** @type {any} */ (e).code !== 'ENOENT') throw e; // it has none, as most threads don’t
      }
    // The new names are on disk before the delete is, which a store that’s closing would drop.
    if (aside.length) syncFolder(join(store.dir, REVIEWS));
    if (aside.length && (store.retiring || !store.writable)) throw store.cause;
    return aside;
  } catch (e) {
    putBack(store, aside);
    const { code, message } = /** @type {any} */ (e);
    throw httpError(
      503,
      // Over a sheet its toast is one line until it’s pointed at (tests/uat/shell/toast.md), so the reason comes first.
      `Review files can’t be set aside (${code ?? message}), so ${what} wasn’t deleted, and nothing changed. Check Postbox’s data folder, then try again.`,
    );
  }
}

/** Gives folders set aside their names back. One that can’t have it gets it at its next write, or at the next start. @param {any} store @param {string[]} threadIds */
function putBack(store, threadIds) {
  for (const id of threadIds)
    try {
      renameSync(folderOf(store, id) + ERASED, folderOf(store, id));
    } catch (e) {
      console.error(`Postbox couldn’t put a conversation’s review files back yet: ${/** @type {Error} */ (e).message}`);
    }
}

/** The removals under way, a store each, as one promise that settles when the last of them has (asideRemoved). */
const removing = new WeakMap();

/**
 * Removes the folders set aside for threads just deleted, once that is on disk. One that fails is finished at the next
 * load or Retry (settleErased). @param {any} store @param {string[]} threadIds
 */
export function removeAside(store, threadIds) {
  const removed = removeNow(store, threadIds);
  removing.set(
    store,
    Promise.allSettled([removing.get(store), removed]).then(() => {}),
  );
  return removed;
}

/**
 * Settles once every removal begun before it has, removed or failed: a delete's ends after its commit is synced, which
 * a busy disk holds for seconds (#2617). @param {any} store @returns {Promise<unknown>}
 */
export const asideRemoved = (store) => removing.get(store) ?? Promise.resolve();

/** @param {any} store @param {string[]} threadIds */
async function removeNow(store, threadIds) {
  const aside = store.dir ? threadIds.filter((id) => PLAIN.test(id) && existsSync(folderOf(store, id) + ERASED)) : [];
  if (!aside.length) return;
  await store.flush();
  await each(aside, (id) => rm(folderOf(store, id) + ERASED, { recursive: true, force: true }));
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
