// Which lines of a review's text a revision keeps (#2213, designs/review-experience.md, decision 9 as the owner ruled it
// on 11 December 2026): a sent line comment follows its line only when the diff keeps that line, unchanged in place or
// moved inside a block with a line found once in each text, and never by a match of its text alone. Where the line diff
// itself pairs two alike lines, as when one function's body changes and the next is deleted, the comment follows that
// diff, as the page draws it, so a deleted function's closing brace can carry its comment onto the brace the diff kept
// in its place. Pure, so the server and the tests share it.

import { diffLines } from './line-diff.mjs';
import { findQuote, splitLines } from './review-diff.mjs';

/** The most cells the line diff fills for the changed middle of a text; past it, only lines found once on each side pair. */
const CELLS = 4_000_000;
/** The fewest lines a moved block has for its lines to follow it. */
const BLOCK = 2;

/**
 * Each old line the diff keeps, 1-based, with its line in the new text: the diff the page draws (diffLines), whose
 * lines the two texts start with pair first, as it pairs them; past CELLS, the lines found exactly once in each pair
 * instead (as patience diff anchors them). Then a run of BLOCK or more old lines the diff dropped that appears whole
 * among the new lines it added, holding a line found once in each text, is a moved block, and its lines pair too. Linear in the text, but for the diff of its changed middle.
 * @param {string[]} was @param {string[]} now
 * @returns {Map<number, number>}
 */
export function keptLines(was, now) {
  /** @type {Map<number, number>} */
  const kept = new Map();
  let head = 0;
  while (head < was.length && head < now.length && was[head] === now[head]) kept.set(head + 1, ++head);
  // No trim at the end: the line diff pairs a text’s last lines its own way, and the page draws that diff.
  const a = was.slice(head);
  const b = now.slice(head);
  const pairs = a.length * b.length <= CELLS ? diffPairs(a, b) : onceEachPairs(a, b);
  const once = onceInEach(was, now);
  for (const [i, j] of [...pairs, ...movedPairs(a, b, pairs, once)]) kept.set(head + i + 1, head + j + 1);
  return kept;
}

/** The pairs of 0-based lines the line diff keeps. @param {string[]} a @param {string[]} b @returns {[number, number][]} */
function diffPairs(a, b) {
  if (!a.length || !b.length) return [];
  return diffLines(a, b)
    .filter((r) => r.kind === 'same')
    .map((r) => /** @type {[number, number]} */ ([/** @type {number} */ (r.o) - 1, /** @type {number} */ (r.n) - 1]));
}

/**
 * The pairs of 0-based lines found exactly once in each text, the longest run of them in the same order on both sides
 * (a longest increasing subsequence, O(n log n)). @param {string[]} a @param {string[]} b @returns {[number, number][]}
 */
function onceEachPairs(a, b) {
  const count = (/** @type {string[]} */ xs) => {
    /** @type {Map<string, number>} */
    const m = new Map();
    for (const [i, x] of xs.entries()) m.set(x, m.has(x) ? -1 : i);
    return m;
  };
  const inA = count(a);
  const inB = count(b);
  /** @type {[number, number][]} */
  const both = [];
  for (const [x, i] of inA) if (i >= 0 && (inB.get(x) ?? -1) >= 0) both.push([i, /** @type {number} */ (inB.get(x))]);
  both.sort((p, q) => p[0] - q[0]);
  /** @type {number[]} */
  const ends = [];
  /** @type {number[]} */
  const before = [];
  for (const [k, [, j]] of both.entries()) {
    let lo = 0;
    let hi = ends.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (both[ends[mid]][1] < j) lo = mid + 1;
      else hi = mid;
    }
    before[k] = lo ? ends[lo - 1] : -1;
    ends[lo] = k;
  }
  /** @type {[number, number][]} */
  const out = [];
  for (let k = ends.length ? ends[ends.length - 1] : -1; k >= 0; k = before[k]) out.unshift(both[k]);
  return out;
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

/**
 * Moves comments from lines of one text to the same lines of the next (#123). A comment on a line that changed goes to
 * the line that replaced it; one on a line that went, to the next line after it, or the last. Either is marked moved.
 * A comment on a selection (#179) follows its quote instead, to where it is nearest that line. When the quote is gone,
 * it’s a comment on that line, marked moved, and gone keeps the quote it had.
 * @template {{ line?: number, col?: number, endLine?: number, endCol?: number, quote?: string, moved?: boolean, gone?: string }} C
 * @param {C[]} comments @param {string} from @param {string} to
 * @returns {C[]}
 */
export function followLines(comments, from, to) {
  if (!comments.some((c) => typeof c.line === 'number')) return comments;
  const rows = diffLines(splitLines(from), splitLines(to));
  const last = splitLines(to).length;
  return comments.map((c) => {
    const i = rows.findIndex((r) => r.o === c.line);
    if (i < 0) return c;
    const same = rows[i].kind === 'same';
    const line = same ? /** @type {number} */ (rows[i].n) : (rows.slice(i).find((r) => r.n !== undefined)?.n ?? last);
    if (typeof c.quote !== 'string' || typeof c.col !== 'number') return same ? { ...c, line } : { ...c, line, moved: true };
    const found = findQuote(to, c.quote, line);
    const { col: _c, endLine: _l, endCol: _e, quote, moved: _m, gone: _g, ...rest } = c;
    return /** @type {C} */ (found ? { ...rest, ...found, quote } : { ...rest, line, moved: true, gone: quote });
  });
}
