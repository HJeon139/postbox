// Where a review’s finished threads are as its text changes (designs/architecture/review-threads.md, “Changes to a
// thread”). No revision moves one: where it opens again is read from the lines each revision since said it kept. An open
// one goes with its text at each revision, by review-place.mjs.

import { quoteOf } from '../shared/review-comments.mjs';
import { excerptOf, findQuote, splitLines } from '../shared/review-diff.mjs';
import { places } from '../shared/review-follow.mjs';

/**
 * @typedef {import('./review-index.mjs').Thread} Thread
 * @typedef {import('./review-index.mjs').Change} Change
 * @typedef {import('./review-index.mjs').Place} Place
 * @typedef {import('./review-index.mjs').Run} Run
 * @typedef {string | undefined} Text  a review’s text, or none for one of an app
 */

/** The most threads in one line, and read before others get a turn. */
export const BATCH = 500;
export const yieldTurn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The line of a revision with which of the old text’s lines it kept, as runs. Unchanged text is one whole run, and so is an
 * app’s review, which has none to change. Between a text and an app, nothing is kept.
 * @param {number} revision  the new one @param {Text} from @param {Text} to @returns {import('./review-index.mjs').RevisionLine}
 */
export function keptLine(revision, from, to) {
  if (from === to) return { k: 'r', r: revision, kept: [[1, 1, splitLines(from).length]] };
  const isText = typeof from === 'string' && typeof to === 'string';
  return { k: 'r', r: revision, kept: isText ? runsOf(places(from, to).kept) : [] };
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

/** A thread’s old text: its lines and those around them, or the part of the app it’s on. @param {Place} place @param {string[]} lines @returns {import('./review-index.mjs').OldText} */
export function oldText(place, lines) {
  if (typeof place.line !== 'number') return [place.anchor ?? '', 0];
  const { excerpt, row } = excerptOf(lines, place.line, place.endLine ?? place.line);
  return [excerpt, row];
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
