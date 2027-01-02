// The items of a list that pass a named test, kept beside the list so a turn finds them without reading every item of
// the thread (#2113, designs/508/2113-open-cards.md, “The design”). Built lazily from the list, kept beside it in a
// WeakMap, never in the state.

import { REVIEW_KEYS, waitsOn, waitsOnPerson } from './review-states.mjs';
import { openSteps } from './room-line.mjs';
import { dropSorted, placeSorted, seek } from './sorted-positions.mjs';

/** @typedef {{ test: (it: any) => boolean, keys: readonly string[] }} Mark */

/**
 * Whether an item is the person’s own word: a message they didn’t take back, or an answer that isn’t the stand-in’s
 * (server/stand-in-waits.mjs, #2911). @param {any} it
 */
export const isPersons = (it) => !it?.removed && (it?.kind === 'user' || (it?.kind === 'voice' && !it.standIn));

/**
 * Whether an item is a reply its replay replaced (server/remote/turns-resume.mjs): the page draws nothing for it
 * (app/js/speaker-line.mjs, drawsNothing), so it never waits for the person and no need may name it (#2294). @param {any} it
 */
export const replacedReply = (it) => it?.kind === 'agent' && it.status === 'replaced';

/** The cards that wait while their status is open (server/card-needs.mjs, needOf). */
const OPEN_KINDS = new Set(['hop', 'permission', 'toolask', 'viewask']);

/**
 * Whether an item is a card that can still wait for the person: needOf can make a need of it, for some session and
 * turns (designs/508/2113-open-cards.md, “The design”, `cards`). It reads only fields that are its index’s keys, so a
 * patch that opens a card again marks it again.
 * @param {any} it
 */
function waits(it) {
  if (OPEN_KINDS.has(it?.kind)) return it.status === 'open';
  if (it?.kind === 'block') return waitsOnPerson(it) || (!it.answered && it.question === true);
  if (it?.kind !== 'agent' || replacedReply(it)) return false;
  return (it.status === 'failed' && !it.dismissed) || (Boolean(it.asks) && !it.asksSeen);
}

/** A message of the person’s that isn’t a command. @param {any} it */
const personSaid = (it) => it?.kind === 'user' && !it.removed && Boolean(it.text?.trim()) && !it.text.startsWith('/');

/**
 * Each index by name: the test an item passes, and the patch keys that can make it pass, which are every field the
 * test reads but `kind`, which no patch sets.
 */
const MARKS = /** @type {const} */ ({
  reacted: { test: (/** @type {any} */ it) => (it?.reactions?.length ?? 0) > 0, keys: ['reactions'] },
  cards: { test: waits, keys: ['status', 'answered', 'block', 'question', 'dismissed', 'asks', 'asksSeen', ...REVIEW_KEYS] },
  // The person’s own messages, for server/standing-ask.mjs.
  said: { test: personSaid, keys: ['text', 'removed'] },
  // The person’s own words (messages not taken back, and answers that aren’t the stand-in’s), for the stand-in (#2911).
  persons: { test: isPersons, keys: ['removed', 'standIn'] },
  // What the person asked for or turned down that still stands, as the reader marked it (server/standing-reader.mjs, #2310).
  kept: { test: (/** @type {any} */ it) => Boolean(it?.kept) && !it.removed, keys: ['kept', 'removed'] },
  // What that reader reads: the person’s messages, and their answers to a block that aren’t the stand-in’s. Not
  // Postbox’s own lines in their voice, such as a permission card’s answer, which have no block.
  heard: {
    test: (/** @type {any} */ it) => (it?.kind === 'voice' && Boolean(it.blockItemId) && !it.standIn && !it.removed) || personSaid(it),
    keys: ['text', 'removed', 'standIn'],
  },
  // A turn’s end marks these stalled (stallSteps).
  running: {
    test: (/** @type {any} */ it) =>
      it?.kind === 'block' && it.block?.type === 'progress' && (it.block.steps ?? []).some((/** @type {any} */ st) => st?.state === 'running'),
    keys: ['block'],
  },
  // The app’s new code revises these (server/app-review.mjs, #2221).
  appReviews: {
    test: (/** @type {any} */ it) => it?.kind === 'block' && it.valid && it.block?.type === 'review' && it.block.format === 'app' && !it.closed,
    keys: ['block', 'closed'],
  },
  // A review block that isn’t closed, whose pictures a turn start reads (openReviewsIn, #2581).
  openReviews: {
    test: (/** @type {any} */ it) => it?.kind === 'block' && it.block?.type === 'review' && !it.closed,
    keys: ['block', 'closed'],
  },
  // A stalled room wakes their agents (server/stall-wakes.mjs, #1746).
  progress: {
    test: (/** @type {any} */ it) => openSteps(it) > 0,
    keys: ['block', 'valid'],
  },
  // A stalled room wakes their authors too (server/stall-wakes.mjs, #2586).
  authorTurn: {
    test: (/** @type {any} */ it) => it?.kind === 'block' && it.valid && it.block?.type === 'review' && waitsOn(it) === 'author',
    keys: ['block', 'valid', ...REVIEW_KEYS],
  },
});

/** @typedef {keyof typeof MARKS} MarkName */
/** @typedef {{ at: number[], seen: number, items: any[] | null }} MarkedIndex */

/** @type {Record<string, WeakMap<readonly any[], MarkedIndex>>} */
const INDEXES = Object.fromEntries(Object.keys(MARKS).map((name) => [name, new WeakMap()]));

/** Each index with its test and keys, built once: every item patch reads it (noteMarked). */
const EACH = Object.entries(MARKS).map(([name, mark]) => ({ index: INDEXES[name], ...mark }));

/**
 * The list's index for a test, with the entries appended since the last read marked as they are now. Exact without a
 * check on read: an entry before `seen` changes what a test reads only by a patch of its keys, or by being replaced in
 * place (a move's stub), and each of those marks its position again (noteMarked, noteReplacedMarked).
 */
function markedIndexOf(/** @type {readonly any[]} */ list, /** @type {MarkName} */ name) {
  const { test } = MARKS[name];
  let ix = INDEXES[name].get(list);
  if (!ix) {
    ix = { at: [], seen: 0, items: null };
    INDEXES[name].set(list, ix);
  }
  for (; ix.seen < list.length; ix.seen++)
    if (test(list[ix.seen])) {
      ix.at.push(ix.seen);
      ix.items = null;
    }
  return ix;
}

/**
 * The list's items that pass the named test, in list order: as list.filter(test), in O(the items that pass) when the
 * index changed since the last read, O(1) when it didn't, and amortized O(1) for each item appended. Read only: the
 * same array is given again until the index changes. @param {readonly any[]} list @param {MarkName} name
 */
export function markedItemsOf(list, name) {
  const ix = markedIndexOf(list, name);
  // Kept until the index changes, so a turn's several reads of one thread build it once. Read only.
  ix.items ??= ix.at.map((p) => list[p]);
  return ix.items;
}

/**
 * The first of the list's items that pass the named test and `pick`, in list order, or undefined: it stops there, as
 * a find over the list did. @param {readonly any[]} list @param {MarkName} name @param {(it: any) => boolean} pick
 */
export function firstMarked(list, name, pick) {
  for (const p of markedIndexOf(list, name).at) if (pick(list[p])) return list[p];
  return undefined;
}

/**
 * The last of the list’s items that pass the named test, or undefined: O(1) once indexed, and amortized O(1) for each
 * item appended. @param {readonly any[]} list @param {MarkName} name
 */
export function lastMarked(list, name) {
  const { at } = markedIndexOf(list, name);
  return at.length ? list[at[at.length - 1]] : undefined;
}

/**
 * The positions in [from, below) of the list's items that pass the named test, newest first, at most n, and whether
 * more are left there: two binary searches and n reads, however long the list.
 * @param {readonly any[]} list @param {MarkName} name @param {number} below @param {number} from @param {number} n
 */
export function markedBelow(list, name, below, from, n) {
  const { at } = markedIndexOf(list, name);
  const lo = seek(at, from);
  const hi = Math.max(lo, seek(at, below));
  const start = Math.max(lo, hi - n);
  return { at: at.slice(start, hi).reverse(), more: start > lo };
}

/**
 * The positions from `from` on of the list's items that pass the named test, oldest first, at most n, and whether more
 * are left after them: one binary search and n reads, however long the list.
 * @param {readonly any[]} list @param {MarkName} name @param {number} from @param {number} n
 */
export function markedFrom(list, name, from, n) {
  const { at } = markedIndexOf(list, name);
  const lo = seek(at, from);
  return { at: at.slice(lo, lo + n), more: lo + n < at.length };
}

/** Marks position p again in one index: in it if its entry passes the test now, out of it if not. */
function mark(/** @type {readonly any[]} */ list, /** @type {number} */ p, /** @type {(typeof EACH)[number]} */ m) {
  const ix = m.index.get(list);
  if (!ix || p >= ix.seen) return; // one the index hasn't reached yet is read as it is when it does
  if (m.test(list[p])) placeSorted(ix.at, p);
  else dropSorted(ix.at, p);
  ix.items = null; // a stub replaces its item even when the position stays
}

/**
 * Tells each index whose keys a patch of the entry at position p sets.
 * @param {readonly any[]} list @param {number} p @param {Record<string, unknown>} patch
 */
export function noteMarked(list, p, patch) {
  for (const m of EACH) if (m.keys.some((k) => Object.hasOwn(patch, k))) mark(list, p, m);
}

/** Tells every index that the entry at position p was replaced in place (item.move's stub). @param {readonly any[]} list @param {number} p */
export function noteReplacedMarked(list, p) {
  for (const m of EACH) mark(list, p, m);
}
