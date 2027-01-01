// The typed copies of review pictures a running turn lets its agent open (#2581, #2731; designs/architecture/
// permissions.md, “A Read of a review picture’s copy needs no card”): which copies a turn holds, the Read of one that
// needs no card, and the tidy that leaves a held copy until its turn ends.

import { lstatSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { reviewFolder } from './review-folders.mjs';
import { typedName } from './review-picture-files.mjs';

/** @typedef {import('./review-picture-files.mjs').Copy} Copy */

/**
 * The typed copies a running turn here lets its agent open by path (ctx.readFiles), each with how many turns do. Its
 * harness opens the path itself, at any time in the turn, so the copy stays as long as the grant: tidyTyped leaves it,
 * and tidies once the last turn that granted it has ended (granted). @type {Map<string, number>}
 */
const grants = new Map();
/** The reviews whose tidy left a granted copy, by folder, to tidy again once no turn grants it. @type {Map<string, () => Promise<void>>} */
const tidyLater = new Map();

/** A copy a turn lets its agent open: its path, and the file it was checked as. @typedef {{ path: string, copy: Copy }} Granted */

/** A copy’s file, as a turn’s grants key it. @param {Copy} c */
const fileKey = (c) => `${c.dev}:${c.ino}`;

/**
 * Lets the turn’s agent open these copies (ctx.readFiles), each as long as its name is still the file it was checked
 * as, and the turn keeps which file each path was (pictureReads), so a read gives no path it can’t open, nor one whose
 * file changed since its turn let it (mayOpen); each copy stays while the turn runs (granted), as the grant does.
 * Without rules (a turn written into a live Claude Code process, or a copy a read gives), the turn holds them, its
 * arguments don’t, and its permission_prompt allows each one’s Read (grantedRead).
 * @param {any} turn @param {any} ctx @param {Granted[]} files @param {{ rules?: boolean }} [o]
 */
export function grantTo(turn, ctx, files, { rules = true } = {}) {
  const fresh = files.filter((f) => turn.pictureReads?.get(f.path) !== fileKey(f.copy) && stillIs(f));
  if (!fresh.length) return;
  if (rules) ctx.readFiles = [...new Set([...(ctx.readFiles ?? []), ...fresh.map((f) => f.path)])];
  turn.pictureReads = new Map([...(turn.pictureReads ?? []), ...fresh.map((f) => /** @type {[string, string]} */ ([f.path, fileKey(f.copy)]))]);
  granted(
    fresh.map((f) => f.path),
    turn.exited ?? Promise.resolve(),
  );
}

/**
 * Whether a tool call is a Read of a copy the session’s running turn lets its agent open (grantTo), still the file it
 * was checked as: permission_prompt allows it with no card (#2581), as a Read rule would have, for a turn that holds
 * a copy without one: one written into a live Claude Code process, or one whose read gave the copy’s path (#2731).
 * @param {any} turn @param {unknown} tool @param {any} input
 */
export function grantedRead(turn, tool, input) {
  const path = tool === 'Read' && typeof input?.file_path === 'string' ? input.file_path : null;
  const key = path ? turn?.pictureReads?.get(path) : undefined;
  if (!key) return false;
  const s = lstatSync(/** @type {string} */ (path), { throwIfNoEntry: false });
  return Boolean(s?.isFile() && fileKey(s) === key);
}

/** Whether a copy’s name is still the file it was checked as. @param {Granted} f */
function stillIs(f) {
  const s = lstatSync(f.path, { throwIfNoEntry: false });
  return Boolean(s?.isFile() && fileKey(s) === fileKey(f.copy));
}

/** Whether the turn lets its agent open this copy: its path, as the file it was checked as. @param {any} turn @param {{ path?: string, copy?: Copy }} at */
export const mayOpen = (turn, at) => Boolean(at.path && at.copy && turn?.pictureReads?.get(at.path) === fileKey(at.copy));

/**
 * Keeps each of these copies while `until` hasn’t settled (a turn’s exit), as the grant to open it lasts.
 * @param {string[]} paths @param {Promise<unknown>} until
 */
function granted(paths, until) {
  const own = [...new Set(paths)];
  for (const p of own) grants.set(p, (grants.get(p) ?? 0) + 1);
  const end = () => {
    const folders = new Set();
    for (const p of own) {
      const n = (grants.get(p) ?? 1) - 1;
      if (n > 0) grants.set(p, n);
      else {
        grants.delete(p);
        folders.add(dirname(p));
      }
    }
    for (const f of folders) {
      const again = tidyLater.get(f);
      if (again && ![...grants.keys()].some((p) => dirname(p) === f)) {
        tidyLater.delete(f);
        again().catch(() => {}); // housekeeping: the review’s next update tidies what this can’t
      }
    }
  };
  until.then(end, end);
}

/**
 * Removes the typed copies a review’s current files don’t have (#2581): those an update replaced, one a read of an
 * earlier revision made since (#2731), and what a crash left, so after it the folder holds at most one copy a picture
 * the review shows (review-copies.mjs, tidy). A temporary file is named by its copy too, so one being written for a
 * picture the review shows stays. A copy a running turn lets its agent open stays until that turn ends (granted). The
 * item is read, then written to disk, before anything goes.
 * @param {any} store @param {string} threadId @param {string} itemId
 */
export async function tidyTyped(store, threadId, itemId) {
  const folder = reviewFolder(store, threadId, `${itemId}.typed`);
  const names = folder ? await readdir(folder).catch(() => []) : [];
  const item = store.pending.item(threadId, itemId);
  if (!folder || !item || !names.length) return;
  const shown = new Set((item.files ?? []).filter((/** @type {any} */ f) => f.sha256).map((/** @type {any} */ f) => typedName(f.sha256)));
  const unshown = names.filter((n) => !shown.has(n.slice(0, 32)));
  const gone = unshown.filter((n) => !grants.has(join(folder, n)));
  if (gone.length < unshown.length) tidyLater.set(folder, () => tidyTyped(store, threadId, itemId));
  if (!gone.length) return;
  await store.flush();
  // Looked at again, one by one: a turn may have been let open one while the flush ran, as a read of an earlier revision does.
  for (const n of gone) {
    if (grants.has(join(folder, n))) tidyLater.set(folder, () => tidyTyped(store, threadId, itemId));
    else await rm(join(folder, n), { force: true });
  }
}
