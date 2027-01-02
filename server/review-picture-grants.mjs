// The typed copies of review pictures a running turn lets its agent open (#2581, #2731; designs/architecture/
// permissions.md, “A Read of a review picture’s copy needs no card”): which copies a turn holds, the Read of one that
// needs no card, and the tidy that leaves a copy while any read or turn uses it.

import { lstatSync } from 'node:fs';
import { readdir, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import { reviewFolder } from './review-folders.mjs';
import { typedName } from './review-picture-name.mjs';

/** @typedef {import('./review-picture-files.mjs').Copy} Copy */

/** Active readers and turns, by copy path. Keeping a file gives no permission to open it. @type {Map<string, number>} */
const held = new Map();
/** A removal already started when a reader arrived. @type {Map<string, Promise<void>>} */
const removing = new Map();
/** The tidy to run again when a copy’s last user leaves. @type {Map<string, () => Promise<void>>} */
const tidyLater = new Map();

/** A copy a turn lets its agent open: its path, and the file it was checked as. @typedef {{ path: string, copy: Copy }} Granted */

/** A copy’s file, as a turn’s grants key it. @param {Copy} c */
const fileKey = (c) => `${c.dev}:${c.ino}`;

/**
 * Lets the turn’s agent open these copies (ctx.readFiles), each as long as its name is still the file it was checked
 * as, and the turn keeps which file each path was (pictureReads), so a read gives no path it can’t open, nor one whose
 * file changed since its turn let it (mayOpen); each copy stays while the turn runs (keepUntilExit), as the grant does.
 * Without rules (a turn written into a live Claude Code process, or a copy a read gives), the turn holds them, its
 * arguments don’t, and its permission_prompt allows each one’s Read (grantedRead).
 * @param {any} turn @param {any} ctx @param {Granted[]} files @param {{ rules?: boolean }} [o]
 */
export function grantTo(turn, ctx, files, { rules = true } = {}) {
  const fresh = files.filter((f) => turn.pictureReads?.get(f.path) !== fileKey(f.copy) && stillIs(f));
  if (!fresh.length) return;
  if (rules) ctx.readFiles = [...new Set([...(ctx.readFiles ?? []), ...fresh.map((f) => f.path)])];
  turn.pictureReads = new Map([...(turn.pictureReads ?? []), ...fresh.map((f) => /** @type {[string, string]} */ ([f.path, fileKey(f.copy)]))]);
  keepUntilExit(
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
 * Whether an agent opens a picture with its backend’s file tool (Kiro, Antigravity), so it may read only what its turn was
 * let read at its start (mayOpen). images: whether it sees a picture in this tool’s answer. @param {any} caps @param {boolean} images
 */
export const opensGranted = (caps, images) => caps?.promptImages !== 'paths' && !(images && caps?.promptImages === 'parts');

/**
 * Keeps each typed copy from before its first check through its last use (#2933). A removal already started must
 * finish before the check, even if it fails. A later tidy sees the hold, including while the reader waits.
 */
export function holdCopies() {
  /** @type {Set<string>} */
  const paths = new Set();
  /** @param {string} path */
  function hold(path) {
    if (!paths.has(path)) {
      paths.add(path);
      held.set(path, (held.get(path) ?? 0) + 1);
    }
    return removing.get(path)?.catch(() => {}); // the tidy reports the error; check what’s on disk
  }
  function release() {
    const folders = new Map();
    for (const path of paths) {
      const n = (held.get(path) ?? 1) - 1;
      if (n > 0) held.set(path, n);
      else {
        held.delete(path);
        const again = tidyLater.get(path);
        if (again) folders.set(dirname(path), again);
        tidyLater.delete(path);
      }
    }
    paths.clear();
    for (const again of folders.values()) again().catch(() => {}); // the next update tidies what this can’t
  }
  return { hold, release };
}

/** Extends a hold through the turn’s exit for a grant or a transfer to a host. @param {string[]} paths @param {Promise<unknown>} until */
export function keepUntilExit(paths, until) {
  const { hold, release } = holdCopies();
  for (const path of paths) void hold(path); // already held and checked during fitting
  until.then(release, release);
}

/** Removes a copy once, even when two updates tidy at once. @param {string} path */
async function removeCopy(path) {
  const pending = removing.get(path);
  if (pending) return pending;
  const done = rm(path, { force: true });
  removing.set(path, done);
  try {
    await done;
  } finally {
    removing.delete(path);
  }
}

/**
 * Removes the typed copies a review’s current files don’t have (#2581): those an update replaced, one a read of an
 * earlier revision made since (#2731), and what a crash left, so after it the folder holds at most one copy a picture
 * the review shows (review-copies.mjs, tidy). Each read or turn keeps the copies it uses and
 * their drafts until it finishes with them. The item is read, then written to disk, before anything goes.
 * @param {any} store @param {string} threadId @param {string} itemId
 */
export async function tidyTyped(store, threadId, itemId) {
  const folder = reviewFolder(store, threadId, `${itemId}.typed`);
  const names = folder ? await readdir(folder).catch(() => []) : [];
  const item = store.pending.item(threadId, itemId);
  if (!folder || !item || !names.length) return;
  const shown = new Set((item.files ?? []).filter((/** @type {any} */ f) => f.sha256).map((/** @type {any} */ f) => typedName(item, f.sha256)));
  const unshown = names.filter((n) => !shown.has(n.split('.')[0]));
  // A draft belongs to the same hold as the copy it will become (writtenCopy).
  const busy = (/** @type {string} */ name) => {
    const path = join(folder, name.replace(/\.[a-f0-9]{12}\.tmp$/, ''));
    if (!held.has(path)) return false;
    tidyLater.set(path, () => tidyTyped(store, threadId, itemId));
    return true;
  };
  const gone = unshown.filter((n) => !busy(n));
  if (!gone.length) return;
  await store.flush();
  // A reader can arrive during the flush or any earlier removal.
  for (const n of gone) if (!busy(n)) await removeCopy(join(folder, n));
}
