// The items of a list that pass a named test, kept beside the list so a turn finds them without reading every item of
// the thread (#2113): the items with reactions (reactionLines, server/thread-catch-up.mjs), whatever their age, and the
// cards that may wait for the person (server/card-needs.mjs, designs/508/2113-open-cards.md). The fields a test reads
// come when an item is added, or by a patch of one of the test's keys, which the reducer reports (item-index.mjs,
// notePatched), as it reports a patched turnId to the turn index; a position that stops passing (its reactions all
// taken back, its card answered) leaves the index then. Built lazily from the list, kept beside it in a WeakMap, never
// in the state.

import { REVIEW_KEYS, waitsOn, waitsOnPerson } from './review-states.mjs';
import { openSteps } from './room-line.mjs';
import { dropSorted, placeSorted, seek } from './sorted-positions.mjs';

/** @typedef {{ test: (it: any) => boolean, keys: readonly string[] }} Mark */

/**
 * Whether an item is a reply its replay replaced (server/remote/turns-resume.mjs): the page draws nothing for it
 * (app/js/speaker-line.mjs, drawsNothing), so it never waits for the person and no need may name it (#2294). @param {any} it
 */
export const replacedReply = (it) => it?.kind === 'agent' && it.status === 'replaced';

/** The cards that wait while their status is open (server/card-needs.mjs, needOf). */
const OPEN_KINDS = new Set(['hop', 'permission', 'toolask', 'viewask']);

/**
 * Whether an item is a card that can still wait for the person: needOf can make a need of it, for some session and
 * turns (designs/508/2113-open-cards.md). A wake request, permission, tool request or view request while open; a block
 * that asks (an asking type, or AskUserQuestion's `question`) until answered; an agent's reply that failed and wasn't
 * dismissed, or that asks people who haven't all read it, unless a replay replaced it. An empty `asks` still asks, the
 * room's last person (needFor). It reads only fields that are its index's keys, so a patch that opens a card again
 * marks it again.
 * @param {any} it
 */
function waits(it) {
  if (OPEN_KINDS.has(it?.kind)) return it.status === 'open';
  if (it?.kind === 'block') return waitsOnPerson(it) || (!it.answered && it.question === true);
  if (it?.kind !== 'agent' || replacedReply(it)) return false;
  return (it.status === 'failed' && !it.dismissed) || (Boolean(it.asks) && !it.asksSeen);
}

/**
 * Each index by name: the test an item passes, and the patch keys that can make it pass, which are every field the
 * test reads but `kind`, which no patch sets.
 * - reacted: an item with reactions.
 * - cards: a card that can still wait for the person.
 * - said: a message the person wrote, not a command (server/standing-ask.mjs).
 * - running: a progress block with a step still running, which a turn's end marks stalled (stallSteps).
 * - appReviews: an open review of an app, which the app's new code revises (server/app-review.mjs, #2221).
 * - progress: a progress block with open steps, whose agent a stalled room wakes (server/stall-wakes.mjs, #1746).
 * - authorTurn: a review that waits on its author, whom a stalled room wakes too (server/stall-wakes.mjs, #2586).
 */
const MARKS = /** @type {const} */ ({
  reacted: { test: (/** @type {any} */ it) => (it?.reactions?.length ?? 0) > 0, keys: ['reactions'] },
  cards: { test: waits, keys: ['status', 'answered', 'block', 'question', 'dismissed', 'asks', 'asksSeen', ...REVIEW_KEYS] },
  said: { test: (/** @type {any} */ it) => it?.kind === 'user' && Boolean(it.text?.trim()) && !it.text.startsWith('/'), keys: ['text'] },
  running: {
    test: (/** @type {any} */ it) =>
      it?.kind === 'block' && it.block?.type === 'progress' && (it.block.steps ?? []).some((/** @type {any} */ st) => st?.state === 'running'),
    keys: ['block'],
  },
  appReviews: {
    test: (/** @type {any} */ it) => it?.kind === 'block' && it.valid && it.block?.type === 'review' && it.block.format === 'app' && !it.closed,
    keys: ['block', 'closed'],
  },
  // A review block that isn’t closed, whose pictures a turn start reads (openReviewsIn, #2581).
  openReviews: {
    test: (/** @type {any} */ it) => it?.kind === 'block' && it.block?.type === 'review' && !it.closed,
    keys: ['block', 'closed'],
  },
  progress: {
    test: (/** @type {any} */ it) => openSteps(it) > 0,
    keys: ['block', 'valid'],
  },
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
