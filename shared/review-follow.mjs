// Which lines of a review's text a revision keeps (#2213, designs/review-experience.md, decision 9 as the owner ruled it
// on 11 December 2026): a sent line comment follows its line only when the diff keeps that line, unchanged in place or
// moved with a block around it, and never by a match of its text alone, so a comment on one function's closing brace
// never lands on another's. Pure, so the server and the tests share it.

import { diffLines } from './review-diff.mjs';

/** The most cells the line diff fills for the changed middle of a text; past it, only lines found once on each side pair. */
const CELLS = 4_000_000;
/** The fewest lines a moved block has for its lines to follow it. */
const BLOCK = 2;
/** The most places a dropped line is looked for among the added ones. */
const LOOKS = 20;

/**
 * Each old line the diff keeps, 1-based, with its line in the new text. The lines the two texts start and end with
 * pair first; the rest pair by the line diff, or, past CELLS, by the lines found exactly once in each (as patience
 * diff anchors them). Then a run of BLOCK or more old lines the diff dropped that appears whole among the new lines it
 * added is a moved block, and its lines pair too. Linear in the text, but for the diff of its changed middle.
 * @param {string[]} was @param {string[]} now
 * @returns {Map<number, number>}
 */
export function keptLines(was, now) {
  /** @type {Map<number, number>} */
  const kept = new Map();
  let head = 0;
  while (head < was.length && head < now.length && was[head] === now[head]) kept.set(head + 1, ++head);
  let tail = 0;
  while (tail < was.length - head && tail < now.length - head && was[was.length - 1 - tail] === now[now.length - 1 - tail]) {
    kept.set(was.length - tail, now.length - tail);
    tail++;
  }
  const a = was.slice(head, was.length - tail);
  const b = now.slice(head, now.length - tail);
  const pairs = a.length * b.length <= CELLS ? diffPairs(a, b) : onceEachPairs(a, b);
  for (const [i, j] of [...pairs, ...movedPairs(a, b, pairs)]) kept.set(head + i + 1, head + j + 1);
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
 * lines that reads the same as a run of added new lines. @param {string[]} a @param {string[]} b
 * @param {[number, number][]} pairs  what the diff kept @returns {[number, number][]}
 */
function movedPairs(a, b, pairs) {
  const usedA = new Set(pairs.map(([i]) => i));
  const usedB = new Set(pairs.map(([, j]) => j));
  /** @type {Map<string, number[]>} where each added line is, by its text */
  const added = new Map();
  for (const [j, x] of b.entries()) if (!usedB.has(j)) added.set(x, [...(added.get(x) ?? []), j]);
  /** @type {[number, number][]} */
  const out = [];
  for (let i = 0; i < a.length; i++) {
    if (usedA.has(i)) continue;
    let best = { j: -1, n: 0 };
    // The first few places each line was added, so a text of many blank lines costs no more than a few looks a line.
    for (const j of (added.get(a[i]) ?? []).slice(0, LOOKS)) {
      let n = 0;
      while (i + n < a.length && j + n < b.length && !usedA.has(i + n) && !usedB.has(j + n) && a[i + n] === b[j + n]) n++;
      if (n > best.n) best = { j, n };
    }
    if (best.n < BLOCK) continue;
    for (let k = 0; k < best.n; k++) {
      out.push([i + k, best.j + k]);
      usedA.add(i + k);
      usedB.add(best.j + k);
    }
    i += best.n - 1;
  }
  return out;
}
