// One index from an item's id to its place in its conversation's list (#712b, designs/508/712b-item-index.md), so the
// reducer and every reader find an item in O(1), however long the conversation. A conversation's work list is indexed
// the same way, by its entries' ids (#2111): the reducer's work.patch and the ledger's lookup of an entry. It's kept outside the state, in a
// WeakMap keyed by the list itself: it's never in a snapshot, never sent to the page, and goes when its list goes.
//
// The contract: only the reducer writes a list (shared/state.mjs), by appending (item.add, and the item item.move puts
// last) or by replacing one entry in place, which it reports with noteReplaced (the stub item.move leaves behind).
// Nothing removes one item, so a place never shifts. A list that's replaced (a load, a Retry, a held view's copy) is a
// new key, indexed on its first lookup. Within that contract every answer is exact. Outside it, a hit is still checked
// against the list, so a stale hit costs a rebuild rather than a wrong item; a miss is trusted, so an id put in place
// behind the index's back isn't found until the list is indexed again. Ids are unique (newId); among appended
// duplicates the first wins, as find() did.

import { noteMarked, noteReplacedMarked } from './marked-items.mjs';
import { placeSorted } from './sorted-positions.mjs';

/** @typedef {{ at: Map<string, number>, seen: number }} ListIndex */

/** @type {WeakMap<readonly any[], ListIndex>} */
const INDEX = new WeakMap();
let rebuilds = 0;
let builds = 0;

/** Indexes positions from..to-1, keeping an id's earlier place while that place still holds it, as find() would. */
function indexRange(/** @type {readonly any[]} */ list, /** @type {ListIndex} */ ix, from, to) {
  for (let p = from; p < to; p++) {
    const id = list[p]?.id;
    const earlier = ix.at.get(id);
    const earlierHoldsIt = earlier !== undefined && earlier < p && list[earlier]?.id === id;
    if (!earlierHoldsIt) ix.at.set(id, p);
  }
}

/** The list's index, with any entries appended since the last lookup indexed. */
function indexOf(/** @type {readonly any[]} */ list) {
  let ix = INDEX.get(list);
  if (!ix) {
    builds++;
    ix = { at: new Map(), seen: 0 };
    INDEX.set(list, ix);
  }
  if (ix.seen < list.length) {
    indexRange(list, ix, ix.seen, list.length);
    ix.seen = list.length;
  }
  return ix;
}

/** Indexes the list again from nothing: only when a hit found another id at its place, which the reducer never leaves. */
function rebuild(/** @type {readonly any[]} */ list) {
  rebuilds++;
  const ix = { at: new Map(), seen: list.length };
  indexRange(list, ix, 0, list.length);
  INDEX.set(list, ix);
  return ix;
}

/**
 * The first position in the list whose item has this id, or -1. O(1), and amortized O(1) for each item appended.
 * @param {readonly any[]} list @param {string} id
 */
export function positionOf(list, id) {
  let p = indexOf(list).at.get(id);
  if (p !== undefined && list[p]?.id !== id) p = rebuild(list).at.get(id);
  return p ?? -1;
}

/** The first item in the list with this id, or undefined. @template T @param {readonly T[]} list @param {string} id @returns {T | undefined} */
export function itemOf(list, id) {
  const p = positionOf(list, id);
  return p < 0 ? undefined : list[p];
}

/** Tells the index that the entry at position p was replaced in place (item.move's stub). @param {readonly any[]} list @param {number} p */
export function noteReplaced(list, p) {
  const ix = INDEX.get(list);
  const id = list[p]?.id; // a move with no stub leaves undefined there, as it did before the index (#632: never throw after a write)
  if (ix && p < ix.seen && id !== undefined) ix.at.set(id, p);
  noteReplacedMarked(list, p);
}

/** How many times a lookup found the index stale and rebuilt it: 0 in every flow the reducer drives (tests read it). */
export function rebuildCount() {
  return rebuilds;
}

/** How many lists have been indexed from scratch, each O(n): once per list, so a read path that indexes a new copy each time shows here (tests read it). */
export function buildCount() {
  return builds;
}

// A second index on the same lists: each turn's positions, so a turn's own items are found without reading the thread
// (#2113, designs/508/2113-turn-items.md). An item's turnId is set when it's added, except where a patch sets it
// (askAgain, an asking block's update in place, an app's update when last): the reducer reports those with noteTurn.
// Each turn's positions stay sorted, and each is checked on read, so a stale one is skipped, never returned.

/** @typedef {{ by: Map<string, number[]>, seen: number }} TurnIndex */

/** @type {WeakMap<readonly any[], TurnIndex>} */
const TURNS = new WeakMap();

/** Puts p in a turn's sorted positions, once. @param {TurnIndex} ix @param {string} turnId @param {number} p */
function placeTurn(ix, turnId, p) {
  const at = ix.by.get(turnId);
  if (!at) ix.by.set(turnId, [p]);
  else placeSorted(at, p);
}

/** The list's turn index, with any entries appended since the last read indexed by their turnId as it is now. */
function turnIndexOf(/** @type {readonly any[]} */ list) {
  let ix = TURNS.get(list);
  if (!ix) {
    ix = { by: new Map(), seen: 0 };
    TURNS.set(list, ix);
  }
  for (; ix.seen < list.length; ix.seen++) {
    const turnId = list[ix.seen]?.turnId;
    if (turnId) placeTurn(ix, turnId, ix.seen);
  }
  return ix;
}

/**
 * The list's items of a turn, in list order: as list.filter((x) => x?.turnId === turnId), in O(the turn's items) and
 * amortized O(1) for each item appended. @param {readonly any[]} list @param {string} turnId
 */
export function turnItemsOf(list, turnId) {
  const out = [];
  for (const p of turnIndexOf(list).by.get(turnId) ?? []) if (list[p]?.turnId === turnId) out.push(list[p]);
  return out;
}

/**
 * Tells the turn index that a patch set the turnId of the entry at position p. One the index hasn't reached yet is
 * read as it is when it does. @param {readonly any[]} list @param {number} p
 */
export function noteTurn(list, p) {
  const ix = TURNS.get(list);
  const turnId = list[p]?.turnId;
  if (ix && p < ix.seen && turnId) placeTurn(ix, turnId, p);
}

/**
 * Tells the indexes beside the list what a patch of the entry at position p set: its turnId (the turn index) or its
 * other marked fields (shared/marked-items.mjs). The reducer's one call for an item patch. @param {readonly any[]} list
 * @param {number} p @param {Record<string, unknown>} patch
 */
export function notePatched(list, p, patch) {
  if (Object.hasOwn(patch, 'turnId')) noteTurn(list, p);
  noteMarked(list, p, patch);
}
