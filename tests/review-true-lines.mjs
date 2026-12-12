// Edits that know where each line went, for the sweep of where a revision puts comments (#2213): every line has an id it
// keeps through the edit, so a test can tell the true occurrence of a repeated quote from another that reads the same.

/** @typedef {{ id: number, t: string }} Line  one line: its text, and which line it is */

/** A repeatable source of numbers under n (mulberry32). @param {number} seed */
export const random = (seed) => {
  let a = seed;
  return (/** @type {number} */ n) => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) % n;
  };
};
/** @typedef {(n: number) => number} Random */

/** The words comments quote: in every kind of text below, most lines have them, and some twice. */
export const QUOTES = ['Pending', 'await', 'budget'];
const pick = (/** @type {Random} */ r, /** @type {any[]} */ xs) => xs[r(xs.length)];
/** One line of each kind of text: a table’s row, a statement of code, a sentence of prose. */
const KINDS = {
  table: (/** @type {Random} */ r, /** @type {number} */ i) =>
    `| Task ${i} | Q3 | ${pick(r, ['Pending', 'Pending', 'Done'])} | ${pick(r, ['Ana', 'Bo', 'Cy'])} |`,
  code: (/** @type {Random} */ r, /** @type {number} */ i) =>
    pick(r, ['}', '', '  return null;', `  await cache.set(key${i}, value);`, `  const v${i} = await cache.get(key${i}) ?? await load(key${i});`]),
  prose: (/** @type {Random} */ r, /** @type {number} */ i) =>
    pick(r, [
      '',
      '## Costs',
      `The budget of part ${i} is checked, and the budget is shown.`,
      `Part ${i} has a budget of its own.`,
      'The budget is one number.',
    ]),
};
let ids = 0;
/** A text of one kind. @param {Random} r @param {number} size @returns {{ kind: keyof typeof KINDS, lines: Line[] }} */
export function textOf(r, size) {
  const kind = /** @type {keyof typeof KINDS} */ (pick(r, Object.keys(KINDS)));
  return { kind, lines: Array.from({ length: size }, (_v, i) => ({ id: ++ids, t: KINDS[kind](r, i) })) };
}

/** A line’s words that no comment quotes, so an edit to one leaves each quote in the line the same one. @param {string} t */
const wordsOf = (t) => [...t.matchAll(/\w+/g)].filter(([w]) => !QUOTES.includes(w));
/** A line’s k-th such word from its end, or undefined. @param {string} t @param {number} k */
const wordAt = (t, k) => wordsOf(t).at(-k)?.[0];
/** A line with its k-th word from the end changed, if it has one and there’s one to take its place. @param {string} t @param {number} k @param {string | undefined} word */
function withWord(t, k, word) {
  const at = wordsOf(t).at(-k);
  return at && word ? t.slice(0, at.index) + word + t.slice(at.index + at[0].length) : t;
}

/** The edits a revision makes, each keeping the id of every line that is still the same line. */
export const EDITS = {
  /** One change on every line that has it, as a rename or a new quarter in a table. @param {Line[]} ls */
  rename: (ls) =>
    ls.map((l) => ({ ...l, t: l.t.replace('Q3', 'Q4').replaceAll('cache.', 'store.').replace('checked', 'measured').replace('a budget', 'one budget') })),
  /** A run of neighbors reworded, each still itself. @param {Line[]} ls @param {Random} r */
  rewrite: (ls, r) => {
    const at = r(ls.length);
    const n = 2 + r(8);
    return ls.map((l, i) => (i >= at && i < at + n ? { ...l, t: `${l.t} (reworded)` } : l));
  },
  /** Lines added. @param {Line[]} ls @param {Random} r @param {keyof typeof KINDS} kind */
  add: (ls, r, kind) => ls.toSpliced(r(ls.length + 1), 0, ...Array.from({ length: 1 + r(3) }, (_v, i) => ({ id: ++ids, t: KINDS[kind](r, 900 + i) }))),
  /** Lines dropped. @param {Line[]} ls @param {Random} r */
  drop: (ls, r) => ls.toSpliced(r(ls.length), 1 + r(3)),
  /** A block moved. @param {Line[]} ls @param {Random} r */
  move: (ls, r) => {
    const at = r(ls.length);
    const block = ls.slice(at, at + 2 + r(5));
    const rest = ls.toSpliced(at, block.length);
    return rest.toSpliced(r(rest.length + 1), 0, ...block);
  },
  /** One line’s word given to another, which had its own there, as a row’s owner. @param {Line[]} ls @param {Random} r */
  give: (ls, r) => {
    const [a, b, k] = [r(ls.length), r(ls.length), 1 + r(4)];
    return ls.map((l, i) => (i === b ? { ...l, t: withWord(l.t, k, wordAt(ls[a].t, k)) } : l));
  },
  /** A word of each of two lines changed for the other’s, as two rows’ owners. @param {Line[]} ls @param {Random} r */
  swap: (ls, r) => {
    const [a, b, k] = [r(ls.length), r(ls.length), 1 + r(4)];
    const to = new Map([
      [a, wordAt(ls[b].t, k)],
      [b, wordAt(ls[a].t, k)],
    ]);
    return ls.map((l, i) => ({ ...l, t: withWord(l.t, k, to.get(i)) }));
  },
};

/** A revision: one to three edits. @param {Random} r @param {Line[]} was @param {any} kind @returns {{ how: string, now: Line[] }} */
export function revised(r, was, kind) {
  const hows = Array.from({ length: 1 + r(3) }, () => pick(r, Object.keys(EDITS)));
  let now = was;
  for (const how of hows) now = /** @type {any} */ (EDITS)[how](now, r, kind);
  return { how: hows.join('+'), now: now.length ? now : [{ id: ++ids, t: '' }] };
}

/** A comment on the n-th line, and one on every quote in it, each with which occurrence on the line it is. @param {Line[]} lines @param {number} n */
export function commentsOn(lines, n) {
  const { t } = lines[n - 1];
  /** @type {any[]} */
  const out = [{ line: n }];
  for (const quote of QUOTES)
    for (let at = t.indexOf(quote); at > -1; at = t.indexOf(quote, at + 1)) out.push({ line: n, col: at + 1, endLine: n, endCol: at + quote.length, quote });
  return out;
}

/**
 * Where a comment truly is after the edit: its own line, and on it the same occurrence of its quote; or null when the
 * line went, or no longer has it. A line comment’s line has to read as it did. @param {any} c @param {Line[]} was @param {Line[]} now
 */
export function trueAt(c, was, now) {
  const old = was[c.line - 1];
  const line = now.findIndex((l) => l.id === old.id) + 1;
  if (!line) return null;
  const { t } = now[line - 1];
  if (c.quote === undefined) return t === old.t ? { line } : null;
  const nth = old.t.slice(0, c.col - 1).split(c.quote).length - 1;
  let at = -1;
  for (let k = 0; k <= nth; k++) {
    at = t.indexOf(c.quote, at + 1);
    if (at < 0) return null;
  }
  return { line, col: at + 1 };
}
