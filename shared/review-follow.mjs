// Where a revision puts a review's comments, sent or draft, by one rule on the server and the page (#2213, designs/review-experience.md, decision 9 as the owner ruled it
// on 11 December 2026): a sent line comment follows its line only when the diff keeps that line, unchanged in place or
// moved inside a block with a line found once in each text, and never by a match of its text alone. Where the line diff
// itself pairs two alike lines, as when one function's body changes and the next is deleted, the comment follows that
// diff, as the page draws it, so a deleted function's closing brace can carry its comment onto the brace the diff kept
// in its place. Pure, so the server and the tests share it.

import { diffLines } from './line-diff.mjs';
import { findQuote, splitLines } from './review-diff.mjs';

/** The fewest lines a moved block has for its lines to follow it. */
const BLOCK = 2;

/**
 * Each old line a revision keeps, 1-based, with its line in the new text: those the diff the page draws keeps
 * (diffLines), and those of a moved block, a run of BLOCK or more old lines the diff dropped that appears whole among
 * the new lines it added, holding a line found once in each text.
 * @param {string[]} was @param {string[]} now @param {import('./line-diff.mjs').Row[]} [rows]  their diff
 * @returns {Map<number, number>}
 */
export function keptLines(was, now, rows = diffLines(was, now)) {
  const pairs = rows
    .filter((r) => r.kind === 'same')
    .map((r) => /** @type {[number, number]} */ ([/** @type {number} */ (r.o) - 1, /** @type {number} */ (r.n) - 1]));
  return new Map([...pairs, ...movedPairs(was, now, pairs, onceInEach(was, now))].map(([i, j]) => [i + 1, j + 1]));
}

/**
 * Where a revision puts comments (#2213). at(c): the comment’s place on its own text in the new one, or null when that
 * text is gone. On lines the revision keeps, it goes with them; a quote elsewhere by findQuote’s rule (found once,
 * anywhere; more than once, the nearest within NEAR lines); a line comment nowhere else, never by its text alone (the
 * owner’s ruling of 11 December 2026). near(line): the kept line, or else the line that replaced it, the next one
 * after it, or the last.
 * @param {string} from @param {string} to
 */
export function places(from, to) {
  const was = splitLines(from);
  const now = splitLines(to);
  const rows = diffLines(was, now);
  const kept = keptLines(was, now, rows);
  /** @type {number[]} each old line’s nearest new one, by its 1-based number */
  const next = [];
  let after = now.length;
  for (let i = rows.length - 1; i >= 0; i--) {
    after = rows[i].n ?? after;
    if (rows[i].o !== undefined) next[/** @type {number} */ (rows[i].o)] = after;
  }
  const near = (/** @type {number} */ line) => kept.get(line) ?? next[line] ?? line;
  /** @param {any} c */
  const at = (c) => {
    const line = kept.get(c.line);
    const quoted = typeof c.quote === 'string';
    const lines = quoted ? (c.endLine ?? c.line) - c.line + 1 : 1;
    // Its lines kept, and still together: the same text, so a quote keeps its columns too.
    if (line !== undefined && Array.from({ length: lines }, (_v, k) => kept.get(c.line + k)).every((n, k) => n === line + k))
      return quoted ? { line, col: c.col, endLine: line + lines - 1, endCol: c.endCol } : { line };
    return quoted ? findQuote(to, c.quote, near(c.line)) : null;
  };
  return { at, near };
}

/**
 * Moves a draft’s comments from one text to the next (#123), each to its place (places). One whose text is gone goes to
 * the line nearest where it was, marked moved, and gone keeps the quote it had.
 * @template {{ line?: number, col?: number, endLine?: number, endCol?: number, quote?: string, moved?: boolean, gone?: string }} C
 * @param {C[]} comments @param {string} from @param {string} to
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
