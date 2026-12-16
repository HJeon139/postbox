// Where a revision puts a review's comments, sent or draft, by one rule on the server and the page (#2213,
// designs/review-experience.md, decision 9 as the owner ruled it on 11 December 2026): a sent line comment follows its line only when the diff keeps that line, unchanged in place or
// moved inside a block with a line found once in each text, and never by a match of its text alone. Where the line diff
// itself pairs two alike lines, as when one function's body changes and the next is deleted, the comment follows that
// diff, as the page draws it, so a deleted function's closing brace can carry its comment onto the brace the diff kept
// in its place. Pure, so the server and the tests share it.

import { changedLines } from './changed-lines.mjs';
import { diffLines } from './line-diff.mjs';
import { quoteOf } from './review-comments.mjs';
import { quoteFinder, splitLines } from './review-diff.mjs';

/** The fewest lines a moved block has for its lines to follow it. */
const BLOCK = 2;

/**
 * Each old line a revision keeps, 1-based, with its line in the new text: those the diff the page draws keeps
 * (diffLines), and those of a moved block, a run of BLOCK or more old lines the diff dropped that appears whole among
 * the new lines it added, holding a line found once in each text.
 * @param {string[]} was @param {string[]} now @param {import('./line-diff.mjs').Row[]} [rows]  their diff
 * @param {(line: string) => boolean} [once]  whether a line is found once in each text
 * @returns {Map<number, number>}
 */
export function keptLines(was, now, rows = diffLines(was, now), once = onceInEach(was, now)) {
  const pairs = rows
    .filter((r) => r.kind === 'same')
    .map((r) => /** @type {[number, number]} */ ([/** @type {number} */ (r.o) - 1, /** @type {number} */ (r.n) - 1]));
  return new Map([...pairs, ...movedPairs(was, now, pairs, once)].map(([i, j]) => [i + 1, j + 1]));
}

/**
 * Where a revision puts comments (#2213). at(c): the comment’s place on its own text in the new one, or null when that
 * text is gone. On lines the revision keeps, it goes with them; a quote elsewhere by quoteFinder’s rule (found once,
 * anywhere; more than once, the nearest within NEAR lines), from where it would be on the line its own became; a line
 * comment nowhere else, never by its text alone (the owner’s ruling of 11 December 2026). near(line): the kept line, or
 * else the line it became, the next one after it, or the last. kept: those lines (keptLines).
 * @param {string | undefined} from @param {string | undefined} to
 */
export function places(from, to = '') {
  const was = splitLines(from);
  const now = splitLines(to);
  const rows = diffLines(was, now);
  const once = onceInEach(was, now);
  const kept = keptLines(was, now, rows, once);
  const became = changedLines(rows, now.length);
  const find = quoteFinder(to);
  const near = (/** @type {number} */ line) => kept.get(line) ?? became.get(line) ?? now.length;
  /**
   * Where a quote on an old line is looked for: that line where it’s found once in each text, since a line moved on its
   * own keeps no line comment but a quote follows its words; or else the line it became in its run of changes. Nothing
   * looks further for a line both moved and reworded: a word it has may be another’s now, as a row’s owner is (#2232).
   * Once for each line, however many quotes it has.
   */
  const goes = onceEach((/** @type {number} */ line) => {
    const text = was[line - 1] ?? '';
    const on = kept.get(line) ?? (once(text) ? now.indexOf(text) + 1 : near(line));
    return { on, column: columnOn(text, now[on - 1] ?? '') };
  });
  /** @param {any} c */
  const at = (c) => {
    const line = kept.get(c.line);
    if (typeof c.quote !== 'string') return line === undefined ? null : { line };
    const lines = (c.endLine ?? c.line) - c.line + 1;
    // Its lines kept, still together, and the quote truly on them: the same text, so it keeps its columns too.
    const whole = line !== undefined && Array.from({ length: lines }, (_v, k) => kept.get(c.line + k)).every((n, k) => n === line + k);
    if (whole && quoteOf(was, c) === c.quote.replace(/\r\n?/g, '\n')) return { line, col: c.col, endLine: line + lines - 1, endCol: c.endCol };
    const { on, column } = goes(c.line);
    return find(c.quote, on, column(c.col ?? 1));
  };
  return { at, near, kept };
}

/** A function’s answer for each number, worked out once. @template T @param {(n: number) => T} f @returns {(n: number) => T} */
function onceEach(f) {
  /** @type {Map<number, T>} */
  const said = new Map();
  return (n) => {
    if (!said.has(n)) said.set(n, f(n));
    return /** @type {T} */ (said.get(n));
  };
}

/**
 * The column a place on one line has on the line it became: the same before what changed, as far from the end after it.
 * @param {string} old @param {string} next @returns {(col: number) => number}
 */
function columnOn(old, next) {
  let head = 0;
  while (head < old.length && head < next.length && old[head] === next[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < next.length - head && old[old.length - 1 - tail] === next[next.length - 1 - tail]) tail++;
  return (col) => (col - 1 >= old.length - tail && col - 1 >= head ? col + next.length - old.length : col);
}

/**
 * Moves a draft’s comments from one text to the next (#123), each to its place (places). One whose text is gone goes to
 * the line nearest where it was, marked moved, and gone keeps the quote it had.
 * @template {{ line?: number, col?: number, endLine?: number, endCol?: number, quote?: string, moved?: boolean, gone?: string }} C
 * @param {C[]} comments @param {string | undefined} from @param {string | undefined} to
 * @returns {C[]}
 */
export function followLines(comments, from, to) {
  if (!comments.some((c) => typeof c.line === 'number')) return comments;
  const { at, near } = places(from, to);
  return comments.map((c) => {
    if (typeof c.line !== 'number') return c;
    const place = at(c);
    if (typeof c.quote !== 'string') return place ? { ...c, ...place } : { ...c, line: near(c.line), moved: true };
    const { col: _c, endLine: _l, endCol: _e, quote, moved: _m, gone: _g, ...rest } = c;
    return /** @type {C} */ (place ? { ...rest, ...place, quote } : { ...rest, line: near(c.line), moved: true, gone: quote });
  });
}

/**
 * The pairs of 0-based lines in blocks the diff dropped and added elsewhere whole: each run of BLOCK or more dropped old
 * lines that reads the same as a run of added new lines around a line found once in each text, grown out from that line
 * both ways. Linear in the text: each line joins at most one run.
 * @param {string[]} a @param {string[]} b @param {[number, number][]} pairs  what the diff kept
 * @param {(line: string) => boolean} once  whether a line is found once in each text @returns {[number, number][]}
 */
function movedPairs(a, b, pairs, once) {
  const usedA = new Set(pairs.map(([i]) => i));
  const usedB = new Set(pairs.map(([, j]) => j));
  /** @type {Map<string, number>} where each added line found once is */
  const added = new Map();
  for (const [j, x] of b.entries()) if (!usedB.has(j) && once(x)) added.set(x, j);
  const free = (/** @type {number} */ i, /** @type {number} */ j) =>
    i >= 0 && j >= 0 && i < a.length && j < b.length && !usedA.has(i) && !usedB.has(j) && a[i] === b[j];
  /** @type {[number, number][]} */
  const out = [];
  for (let i = 0; i < a.length; i++) {
    const j = added.get(a[i]);
    if (j === undefined || usedA.has(i) || usedB.has(j)) continue;
    let back = 0;
    while (free(i - back - 1, j - back - 1)) back++;
    let ahead = 1;
    while (free(i + ahead, j + ahead)) ahead++;
    if (back + ahead < BLOCK) continue;
    for (let k = -back; k < ahead; k++) {
      out.push([i + k, j + k]);
      usedA.add(i + k);
      usedB.add(j + k);
    }
  }
  return out;
}

/**
 * Whether a line is found exactly once in each text. One pass over each. @param {string[]} was @param {string[]} now
 * @returns {(line: string) => boolean}
 */
function onceInEach(was, now) {
  const count = (/** @type {string[]} */ xs) => {
    /** @type {Map<string, number>} */
    const m = new Map();
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
    return m;
  };
  const inWas = count(was);
  const inNow = count(now);
  return (line) => inWas.get(line) === 1 && inNow.get(line) === 1;
}
