// The line diff a review block draws a revision with (#123), and what decides which of its lines a comment follows
// (review-follow.mjs), so what is drawn as kept is what keeps its comments. Pure, so the browser, the server and the
// tests share it.

/** The most cells the longest common subsequence fills for a whole diff: about 2,000 changed lines by 2,000. */
const CELLS = 4_000_000;
/** A stretch this many times its length is always diffed, whatever the rest spent: it costs no more than reading it. */
const SMALL = 16;

/** The most steps following edits takes for a whole diff, where a stretch is past CELLS with no line of its own. */
const STEPS = 4_000_000;

/** @typedef {{ t: string, kind: 'same' | 'del' | 'add', o?: number, n?: number }} Row  o and n: its old and new line, 1-based */

/**
 * A line diff: the longest common subsequence, or, for a stretch past what’s left of CELLS, the lines found exactly once
 * on each side as anchors (as patience diff takes them) with each gap between them diffed the same way. One line added
 * to a long text costs its length. A stretch past it with no such line is diffed by its edits, which is quick when
 * they’re few (editsInto), and past STEPS is drawn as replaced whole. So the whole diff has a bound, whatever the texts.
 * @param {string[]} a @param {string[]} b @returns {Row[]}
 */
export function diffLines(a, b) {
  /** @type {Row[]} */
  const out = [];
  diffInto(out, { a, i: 0, n: a.length }, { b, j: 0, m: b.length }, { cells: CELLS, steps: STEPS });
  return out;
}

/**
 * @param {Row[]} out @param {{ a: string[], i: number, n: number }} old  lines i to n
 * @param {{ b: string[], j: number, m: number }} next @param {{ cells: number, steps: number }} left  what the whole diff has left
 */
function diffInto(out, { a, i, n }, { b, j, m }, left) {
  // The lines both start with are the same in any case, and pairing them first leaves less to diff.
  while (i < n && j < m && a[i] === b[j]) out.push({ t: b[j], kind: 'same', n: ++j, o: ++i });
  const cells = (n - i) * (m - j);
  if (cells <= left.cells || cells <= SMALL * (n - i + m - j)) {
    left.cells -= cells;
    commonInto(out, { a, i, n }, { b, j, m });
    return;
  }
  let end = 0;
  while (n - end > i && m - end > j && a[n - end - 1] === b[m - end - 1]) end++;
  const pairs = onceEachPairs(a.slice(i, n - end), b.slice(j, m - end));
  let [x, y] = [i, j];
  for (const [p, q] of pairs) {
    diffInto(out, { a, i: x, n: i + p }, { b, j: y, m: j + q }, left);
    out.push({ t: b[j + q], kind: 'same', n: j + q + 1, o: i + p + 1 });
    [x, y] = [i + p + 1, j + q + 1];
  }
  if (pairs.length || end) diffInto(out, { a, i: x, n: n - end }, { b, j: y, m: m - end }, left);
  else if (!editsInto(out, { a, i, n }, { b, j, m }, left)) {
    for (; x < n; x++) out.push({ t: a[x], kind: 'del', o: x + 1 });
    for (; y < m; y++) out.push({ t: b[y], kind: 'add', n: y + 1 });
  }
  for (let k = end; k > 0; k--) out.push({ t: b[m - k], kind: 'same', n: m - k + 1, o: n - k + 1 });
}

/** The longest common subsequence of two stretches of lines, as rows. @param {Row[]} out @param {any} old @param {any} next */
function commonInto(out, { a, i, n }, { b, j, m }) {
  const [i0, j0] = [i, j];
  const L = Array.from({ length: n - i0 + 1 }, () => new Uint16Array(m - j0 + 1));
  for (let x = n - i0 - 1; x >= 0; x--)
    for (let y = m - j0 - 1; y >= 0; y--) L[x][y] = a[i0 + x] === b[j0 + y] ? L[x + 1][y + 1] + 1 : Math.max(L[x + 1][y], L[x][y + 1]);
  while (i < n && j < m)
    if (a[i] === b[j]) out.push({ t: b[j], kind: 'same', n: ++j, o: ++i });
    else if (L[i - i0 + 1][j - j0] >= L[i - i0][j - j0 + 1]) out.push({ t: a[i], kind: 'del', o: ++i });
    else out.push({ t: b[j], kind: 'add', n: ++j });
  while (i < n) out.push({ t: a[i], kind: 'del', o: ++i });
  while (j < m) out.push({ t: b[j], kind: 'add', n: ++j });
}

/**
 * The shortest way from one stretch of lines to the other, by its edits (Myers’ diff), as rows: each round goes one edit
 * further on every diagonal, so few edits in a long stretch of alike lines cost little more than reading it. False, with
 * nothing added, once it has taken every step left. @param {Row[]} out @param {any} old @param {any} next @param {{ steps: number }} left
 */
function editsInto(out, { a, i, n }, { b, j, m }, left) {
  const [N, M] = [n - i, m - j];
  // The furthest old line reached on each diagonal (k, old minus new), and what it was before each round.
  let far = new Int32Array(3);
  const before = [];
  for (let d = 0; ; d++) {
    before.push(far);
    const now = new Int32Array(2 * d + 5);
    left.steps -= now.length;
    for (let k = -d; k <= d; k += 2) {
      let x = stepOf(far, d, k).x;
      while (x < N && x - k < M && a[i + x] === b[j + x - k]) {
        x++;
        left.steps--;
      }
      now[k + d + 2] = x;
      if (x >= N && x - k >= M) return rowsBack(out, { a, i, n }, { b, j, m }, before);
      if (left.steps < 0) return false;
    }
    far = now;
  }
}

/**
 * Where round d starts on diagonal k: one line dropped from the diagonal before, or one added from the one after. far
 * holds diagonals -d - 1 to d + 1. @param {Int32Array} far @param {number} d @param {number} k
 */
function stepOf(far, d, k) {
  const [drop, add] = [far[k + d], far[k + d + 2]];
  const adds = k === -d || (k !== d && drop < add);
  return adds ? { x: add, from: k + 1 } : { x: drop + 1, from: k - 1 };
}

/** The rows of the way editsInto found, read back from its end. @param {Row[]} out @param {any} old @param {any} next @param {Int32Array[]} before */
function rowsBack(out, { a, i, n }, { b, j, m }, before) {
  /** @type {Row[]} */
  const rows = [];
  let [x, y] = [n, m];
  for (let d = before.length - 1; d >= 0; d--) {
    const { x: start, from } = stepOf(before[d], d, x - i - (y - j));
    while (x - i > start && y > j) rows.push({ t: b[--y], kind: 'same', n: y + 1, o: x-- });
    if (!d) break;
    if (from > x - i - (y - j)) rows.push({ t: b[--y], kind: 'add', n: y + 1 });
    else rows.push({ t: a[--x], kind: 'del', o: x + 1 });
  }
  for (const row of rows.reverse()) out.push(row);
  return true;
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
