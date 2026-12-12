// The line diff a review block draws a revision with (#123), and what decides which of its lines a comment follows
// (review-follow.mjs), so what is drawn as kept is what keeps its comments. Pure, so the browser, the server and the
// tests share it.

/** The most cells the longest common subsequence fills for one stretch of changed lines: about 2,000 lines by 2,000. */
const CELLS = 4_000_000;

/** @typedef {{ t: string, kind: 'same' | 'del' | 'add', o?: number, n?: number }} Row  o and n: its old and new line, 1-based */

/**
 * A line diff: the longest common subsequence, or, for a stretch past CELLS, the lines found exactly once on each side
 * as anchors (as patience diff takes them) with each gap between them diffed the same way. One line added to a long
 * text costs its length. A stretch past CELLS with no such line is drawn as replaced whole.
 * @param {string[]} a @param {string[]} b @returns {Row[]}
 */
export function diffLines(a, b) {
  /** @type {Row[]} */
  const out = [];
  diffInto(out, { a, i: 0, n: a.length }, { b, j: 0, m: b.length });
  return out;
}

/** @param {Row[]} out @param {{ a: string[], i: number, n: number }} old  lines i to n @param {{ b: string[], j: number, m: number }} next */
function diffInto(out, { a, i, n }, { b, j, m }) {
  // The lines both start with are the same in any case, and pairing them first leaves less to diff.
  while (i < n && j < m && a[i] === b[j]) out.push({ t: b[j], kind: 'same', n: ++j, o: ++i });
  if ((n - i) * (m - j) <= CELLS) {
    commonInto(out, { a, i, n }, { b, j, m });
    return;
  }
  let end = 0;
  while (n - end > i && m - end > j && a[n - end - 1] === b[m - end - 1]) end++;
  const pairs = onceEachPairs(a.slice(i, n - end), b.slice(j, m - end));
  let [x, y] = [i, j];
  for (const [p, q] of pairs) {
    diffInto(out, { a, i: x, n: i + p }, { b, j: y, m: j + q });
    out.push({ t: b[j + q], kind: 'same', n: j + q + 1, o: i + p + 1 });
    [x, y] = [i + p + 1, j + q + 1];
  }
  if (pairs.length || end) diffInto(out, { a, i: x, n: n - end }, { b, j: y, m: m - end });
  else {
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
