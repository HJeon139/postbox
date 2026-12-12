// Which new line each changed line became (#2213): the line diff drops a run of neighbors and adds another, and says
// nothing of which is which. A comment on a changed line is looked for from the line it became (review-follow.mjs), so a
// quote that is in every row of a table stays on its own row. Pure, so the browser, the server and the tests share it.

/** The most pairs of changed lines compared for a whole diff; past it, a run’s lines pair by their place in it. */
const PAIRS = 400_000;

/**
 * Each dropped line’s new line, by its 1-based number: in each run of changes, the pairing in order that keeps the most
 * of its lines’ words; a dropped line with none, the one that follows it; and the last line past the text’s end.
 * @param {import('./line-diff.mjs').Row[]} rows @param {number} last  how many lines the new text has
 * @returns {Map<number, number>}
 */
export function changedLines(rows, last) {
  /** @type {Map<number, number>} */
  const became = new Map();
  const left = { pairs: PAIRS };
  const idOf = wordIds();
  let after = last;
  for (let i = rows.length; i > 0; ) {
    if (rows[i - 1].kind === 'same') {
      after = /** @type {number} */ (rows[--i].n);
      continue;
    }
    const end = i;
    while (i > 0 && rows[i - 1].kind !== 'same') i--;
    const run = rows.slice(i, end);
    const dels = run.filter((r) => r.kind === 'del');
    const adds = run.filter((r) => r.kind === 'add');
    const to = pairRun(dels, adds, idOf, left);
    let next = after;
    for (let k = dels.length - 1; k >= 0; k--) {
      next = to[k] < 0 ? next : /** @type {number} */ (adds[to[k]].n);
      became.set(/** @type {number} */ (dels[k].o), next);
    }
  }
  return became;
}

/** How alike a line and the one its own words name have to be, for that line to be what it became. */
const NAMED = 0.5;

/**
 * The line a line became wherever it went, told by its own words: those on exactly one line of each text, as a task’s
 * number or a key is. line(n) is the 1-based new line most of old line n’s own words are on, if the two are alike, or
 * undefined. The words are read once, at the first line asked for. @param {string[]} was @param {string[]} now
 */
export function namedLines(was, now) {
  /** @type {{ a: number[][], b: number[][], at: Map<number, number> } | null} */
  let words = null;
  const read = () => {
    const idOf = wordIds();
    const [a, b] = [was.map(idOf), now.map(idOf)];
    const [inA, inB] = [oneLineOf(a), oneLineOf(b)];
    return { a, b, at: new Map([...inB].filter(([w, j]) => j >= 0 && (inA.get(w) ?? -1) >= 0)) };
  };
  return (/** @type {number} */ line) => {
    words ??= read();
    const own = words.a[line - 1] ?? [];
    /** @type {Map<number, number>} */
    const votes = new Map();
    for (const w of new Set(own)) {
      const j = words.at.get(w);
      if (j !== undefined) votes.set(j, (votes.get(j) ?? 0) + 1);
    }
    const [most] = [...votes].sort((x, y) => y[1] - x[1]);
    return most && alike(own, words.b[most[0]]) >= NAMED ? most[0] + 1 : undefined;
  };
}

/** The one line each word is on, or -1 for a word on more. @param {number[][]} lines @returns {Map<number, number>} */
function oneLineOf(lines) {
  /** @type {Map<number, number>} */
  const at = new Map();
  for (const [i, ws] of lines.entries()) for (const w of ws) at.set(w, (at.get(w) ?? i) === i ? i : -1);
  return at;
}

/** A line’s words and marks as sorted numbers, the same for the same word, so two lines compare in one pass. */
function wordIds() {
  /** @type {Map<string, number>} */
  const ids = new Map();
  const idOf = (/** @type {string} */ word) => {
    const id = ids.get(word) ?? ids.size;
    ids.set(word, id);
    return id;
  };
  return (/** @type {string} */ line) => (line.match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu) ?? []).map(idOf).sort((x, y) => x - y);
}

/** How alike two lines are, 0 to 1: the share of their words that both have. @param {number[]} a @param {number[]} b */
function alike(a, b) {
  let both = 0;
  for (let i = 0, j = 0; i < a.length && j < b.length; )
    if (a[i] === b[j]) {
      both++;
      i++;
      j++;
    } else if (a[i] < b[j]) i++;
    else j++;
  return both ? (2 * both) / (a.length + b.length) : 0;
}

/**
 * The index in adds of the line each of dels became, or -1. Lines with no word in common pair in order where nothing
 * else claims them, so a run reworded whole does. @param {import('./line-diff.mjs').Row[]} dels
 * @param {import('./line-diff.mjs').Row[]} adds @param {(line: string) => number[]} idOf @param {{ pairs: number }} left
 * @returns {number[]}
 */
function pairRun(dels, adds, idOf, left) {
  const [n, m] = [dels.length, adds.length];
  if (!m) return dels.map(() => -1);
  if (n * m > left.pairs) return dels.map((_d, k) => Math.min(k, m - 1));
  left.pairs -= n * m;
  const a = dels.map((r) => idOf(r.t));
  const b = adds.map((r) => idOf(r.t));
  const worth = Array.from({ length: n }, (_v, x) => Float32Array.from({ length: m }, (_w, y) => alike(a[x], b[y])));
  const best = Array.from({ length: n + 1 }, () => new Float32Array(m + 1));
  for (let x = n - 1; x >= 0; x--) for (let y = m - 1; y >= 0; y--) best[x][y] = Math.max(worth[x][y] + best[x + 1][y + 1], best[x + 1][y], best[x][y + 1]);
  const out = dels.map(() => -1);
  for (let x = 0, y = 0; x < n && y < m; )
    if (best[x][y] === Math.fround(worth[x][y] + best[x + 1][y + 1])) out[x++] = y++;
    else if (best[x][y] === best[x + 1][y]) x++;
    else y++;
  return out;
}
