// The items of a list that pass a named test, kept beside the list so a turn finds them without reading every item of
// the thread (#2113): the items with reactions (reactionLines, server/thread-catch-up.mjs), whatever their age. An
// item's fields that a test reads come when it's added, or by a patch of one of the test's keys, which the reducer
// reports (item-index.mjs, notePatched), as it reports a patched turnId to the turn index. Built lazily from the list,
// kept beside it in a WeakMap, never in the state; each position is checked on read, so one that stopped passing (its
// reactions all taken back) is skipped.

import { placeSorted } from './sorted-positions.mjs';

/** @typedef {{ test: (it: any) => boolean, keys: readonly string[] }} Mark */

/** Each index by name: the test an item passes, and the patch keys that can make it pass. */
const MARKS = /** @type {const} */ ({
  reacted: { test: (/** @type {any} */ it) => (it?.reactions?.length ?? 0) > 0, keys: ['reactions'] },
});

/** @typedef {keyof typeof MARKS} MarkName */
/** @typedef {{ at: number[], seen: number }} MarkedIndex */

/** @type {Record<string, WeakMap<readonly any[], MarkedIndex>>} */
const INDEXES = Object.fromEntries(Object.keys(MARKS).map((name) => [name, new WeakMap()]));

/** The list's index for a test, with any entries appended since the last read marked as they are now. */
function markedIndexOf(/** @type {readonly any[]} */ list, /** @type {MarkName} */ name) {
  const { test } = MARKS[name];
  let ix = INDEXES[name].get(list);
  if (!ix) {
    ix = { at: [], seen: 0 };
    INDEXES[name].set(list, ix);
  }
  for (; ix.seen < list.length; ix.seen++) if (test(list[ix.seen])) ix.at.push(ix.seen);
  return ix;
}

/**
 * The list's items that pass the named test, in list order: as list.filter(test), in O(the items ever marked) and
 * amortized O(1) for each item appended. @param {readonly any[]} list @param {MarkName} name
 */
export function markedItemsOf(list, name) {
  const { test } = MARKS[name];
  const out = [];
  for (const p of markedIndexOf(list, name).at) if (test(list[p])) out.push(list[p]);
  return out;
}

/**
 * Tells each index whose keys a patch of the entry at position p sets. One the index hasn't reached yet is read as it
 * is when it does. @param {readonly any[]} list @param {number} p @param {Record<string, unknown>} patch
 */
export function noteMarked(list, p, patch) {
  for (const [name, { test, keys }] of Object.entries(MARKS)) {
    if (!keys.some((k) => Object.hasOwn(patch, k))) continue;
    const ix = INDEXES[name].get(list);
    if (ix && p < ix.seen && test(list[p])) placeSorted(ix.at, p);
  }
}
