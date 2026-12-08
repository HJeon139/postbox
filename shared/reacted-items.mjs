// The items of a list with reactions, so a turn's start finds the reactions an agent hasn't been told of without
// reading every item of the thread (#2113; server/thread-catch-up.mjs, reactionLines). Reactions come only by a patch
// (server/reactions.mjs), and on an item of any age, so the reducer reports each (item-index.mjs, notePatched), as it
// reports a patched turnId to the turn index. Built lazily from the list, kept beside it in a WeakMap,
// never in the state; each position is checked on read, so one whose reactions were all taken back is skipped.

import { placeSorted } from './sorted-positions.mjs';

/** @typedef {{ at: number[], seen: number }} ReactedIndex */

/** @type {WeakMap<readonly any[], ReactedIndex>} */
const REACTED = new WeakMap();

const hasReactions = (/** @type {any} */ it) => (it?.reactions?.length ?? 0) > 0;

/** The list's index, with any entries appended since the last read indexed as they are now. */
function reactedIndexOf(/** @type {readonly any[]} */ list) {
  let ix = REACTED.get(list);
  if (!ix) {
    ix = { at: [], seen: 0 };
    REACTED.set(list, ix);
  }
  for (; ix.seen < list.length; ix.seen++) if (hasReactions(list[ix.seen])) ix.at.push(ix.seen);
  return ix;
}

/**
 * The list's items with reactions, in list order: as list.filter((x) => x?.reactions?.length), in O(the items ever
 * reacted to) and amortized O(1) for each item appended. @param {readonly any[]} list
 */
export function reactedItemsOf(list) {
  const out = [];
  for (const p of reactedIndexOf(list).at) if (hasReactions(list[p])) out.push(list[p]);
  return out;
}

/**
 * Tells the index that a patch set the reactions of the entry at position p. One the index hasn't reached yet is read
 * as it is when it does. @param {readonly any[]} list @param {number} p
 */
export function noteReacted(list, p) {
  const ix = REACTED.get(list);
  if (ix && p < ix.seen && hasReactions(list[p])) placeSorted(ix.at, p);
}
