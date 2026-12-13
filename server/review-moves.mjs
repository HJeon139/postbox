// Where a review’s threads go as its text changes (designs/architecture/review-threads.md, “Changes to a thread”): what
// a revision writes, and what a thread’s finish and its reopening do. Where a revision puts a comment is one rule, in
// shared/review-follow.mjs. A finished thread is in no revision’s way: where it reopens is read from the lines each
// revision since said it kept.

import { quoteOf } from '../shared/review-comments.mjs';
import { excerptOf, findQuote, splitLines } from '../shared/review-diff.mjs';
import { places } from '../shared/review-follow.mjs';
import { changed } from './review-index.mjs';

/**
 * @typedef {import('./review-index.mjs').Thread} Thread
 * @typedef {import('./review-index.mjs').Change} Change
 * @typedef {import('./review-index.mjs').Place} Place
 * @typedef {import('./review-index.mjs').Run} Run
 * @typedef {string | undefined} Text  a review’s text, or none for one of an app
 */

/** The most threads placed before others get a turn, and in one line. */
export const BATCH = 500;
const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The lines a revision writes: which of the old text’s lines it kept, and each open or addressed thread that moved, or
 * is outdated since its text went. One that opened again after its text went stays where it is.
 * @param {import('./review-index.mjs').ReviewIndex} index @param {{ revision: number, from: Text, to: Text }} change  the new revision, and both texts
 * @returns {Promise<import('./review-index.mjs').Line[]>}
 */
export async function revisionLines(index, { revision, from, to }) {
  const { kept, at } = moves(from, to);
  const was = splitLines(from);
  /** @type {import('./review-index.mjs').Line[]} */
  const lines = [{ k: 'r', r: revision, kept }];
  const threads = [...index.open.values()].filter((t) => t.old === null);
  for (let i = 0; i < threads.length; i += BATCH) {
    if (i) await yieldTurn();
    /** @type {[string, Change][]} */
    const ch = [];
    for (const thread of threads.slice(i, i + BATCH)) {
      const { place } = thread;
      const now = at(place);
      if (!now) ch.push([thread.id, { s: 'outdated', on: revision - 1, x: oldText(place, was) }]);
      else if (!samePlace(place, now)) ch.push([thread.id, { p: { ...place, ...now }, on: revision }]);
    }
    if (ch.length) lines.push({ k: 's', r: revision, ch });
  }
  return lines;
}

/**
 * What a revision keeps, as runs, and where it puts a comment, or null when its text went. Unchanged text moves
 * nothing, and an app’s review has none to change. Between a text and an app, nothing is kept. A comment on a text with
 * no line of it, as a thread its author adds may be, is on the whole of it, so it stays where it is.
 * @param {Text} from @param {Text} to @returns {{ kept: Run[], at: (place: Place) => Place | null }}
 */
function moves(from, to) {
  if (from === to) return { kept: [[1, 1, splitLines(from).length]], at: (place) => place };
  const onLines = (/** @type {(place: Place) => Place | null} */ at) => (/** @type {Place} */ place) =>
    typeof from === 'string' && typeof place.line !== 'number' ? place : at(place);
  if (typeof from !== 'string' || typeof to !== 'string') return { kept: [], at: onLines(() => null) };
  const { kept, at } = places(from, to);
  return { kept: runsOf(kept), at: onLines(at) };
}

/** Pairs of lines as runs of them. With none kept, one run of no lines says it’s still a text. @param {Map<number, number>} kept @returns {Run[]} */
function runsOf(kept) {
  /** @type {Run[]} */
  const runs = [];
  for (const [old, now] of kept) {
    const last = runs.at(-1);
    if (last && last[0] + last[2] === old && last[1] + last[2] === now) last[2]++;
    else runs.push([old, now, 1]);
  }
  return runs.length ? runs : [[0, 0, 0]];
}

const samePlace = (/** @type {Place} */ a, /** @type {Place} */ b) => ['line', 'col', 'endLine', 'endCol'].every((k) => a[k] === b[k]);

/** A thread’s old text: its lines and those around them, or the part of the app it’s on. @param {Place} place @param {string[]} lines @returns {import('./review-index.mjs').OldText} */
function oldText(place, lines) {
  if (typeof place.line !== 'number') return [place.anchor ?? '', 0];
  const { excerpt, row } = excerptOf(lines, place.line, place.endLine ?? place.line);
  return [excerpt, row];
}

/** A thread as these lines leave it. @param {Thread} thread @param {import('./review-index.mjs').Line[]} lines @returns {Thread} */
function after(thread, lines) {
  let now = thread;
  for (const line of lines) if (line.k === 's') for (const [id, change] of line.ch) if (id === thread.id) now = { ...now, ...changed(now, change) };
  return now;
}

/**
 * What finishing a thread writes: its text then, and the revision it’s on, so it can open again on it. One whose text
 * had gone keeps the old text it has. @param {Thread} thread @param {'resolved' | 'deleted'} status
 * @param {number} revision  the review’s now @param {string[]} lines  its text’s
 * @param {import('./review-index.mjs').Line[]} [made]  what the same change writes before it, as a revision’s lines, which may move the thread
 * @returns {Change}
 */
export function finish(thread, status, revision, lines, made = []) {
  const { place, old } = after(thread, made);
  return old === null ? { s: status, on: revision, x: oldText(place, lines) } : { s: status };
}

/**
 * What opening a finished thread again writes: it’s back on its text, where that is now, or else on the line it had,
 * with its old text, so it’s never on other text without a sign. That line may be past the end of the draft, and then
 * it’s shown on the last: stored there, it would read as its own the next time.
 * @param {Thread} thread @param {number} revision  the review’s now @param {Text} text  its text
 * @param {Run[][] | null} kept  what each revision since thread.on kept, in order, or null when one isn’t known
 * @returns {Change}
 */
export function reopen(thread, revision, text, kept) {
  const { place } = thread;
  const lines = splitLines(text);
  const now = placeNow(place, text ?? '', lines, kept);
  if (now) return { s: 'open', p: { ...place, ...now }, on: revision, x: null };
  return { s: 'open' };
}

/**
 * Where a finished thread’s text is now, or null: a line if every revision since kept it; a quote where it’s found
 * once, or else on its line if that was kept and still has it; a part of an app while the review is of one.
 * @param {Place} place @param {string} text @param {string[]} lines @param {Run[][] | null} kept @returns {Place | null}
 */
function placeNow(place, text, lines, kept) {
  if (typeof place.quote === 'string') {
    // From no line at all, so a quote there twice is on neither.
    const once = findQuote(text, place.quote, Number.NEGATIVE_INFINITY);
    if (once) return once;
  }
  if (!kept) return null;
  if (typeof place.line !== 'number') return kept.every((runs) => runs.length) ? {} : null;
  const line = follow(place.line, kept);
  if (line === null || typeof place.quote !== 'string') return line === null ? null : { line };
  const there = /** @type {any} */ ({ ...place, line, endLine: line + place.endLine - place.line });
  return quoteOf(lines, there) === place.quote.replace(/\r\n?/g, '\n') ? { line, endLine: there.endLine } : null;
}

/** The line a line became through every revision, or null once one didn’t keep it. @param {number} line @param {Run[][]} kept */
function follow(line, kept) {
  /** @type {number | null} */
  let at = line;
  for (const runs of kept) {
    const run = runs.find(([old, , count]) => /** @type {number} */ (at) >= old && /** @type {number} */ (at) < old + count);
    if (!run) return null;
    at += run[1] - run[0];
  }
  return at;
}
