// The line diff a review block draws a revision with, and how draft comments follow their lines into the next text
// (#123). Moved out of app/js/blocks.mjs. Pure, so the browser and the tests share it.

import { cutText } from './text-parts.mjs';

export const splitLines = (src) => String(src ?? '').split(/\r\n?|\n/);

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

/** How far from its line a comment follows text that’s there more than once (#2213). */
export const NEAR = 20;

/**
 * Where quote is in text, as an anchor (1-based lines and columns, endCol its last character’s), or null (#2213): there
 * exactly once, wherever that is, so a moved paragraph keeps its comments; there more than once, the place nearest line
 * if it’s within NEAR lines of it, so a common quote doesn’t land on a match far from its line. (A quote found once
 * follows it however far, the rule decided in designs/review-experience.md, “Threads”.) One pass over the text, so a
 * server can run it on a long draft.
 * @param {string} text @param {string} quote @param {number} line
 * @returns {{ line: number, col: number, endLine: number, endCol: number } | null}
 */
export function findQuote(text, quote, line) {
  const t = text.replace(/\r\n?/g, '\n');
  const q = quote.replace(/\r\n?/g, '\n');
  if (!q) return null;
  const inside = q.split('\n');
  /** @typedef {{ line: number, col: number, endLine: number, endCol: number }} At */
  /** @type {At | null} */
  let first = null;
  /** @type {At | null} */
  let best = null;
  let found = 0;
  let n = 1;
  let start = 0;
  let at = 0;
  for (let k = t.indexOf(q); k > -1; k = t.indexOf(q, k + 1)) {
    for (; at < k; at++)
      if (t[at] === '\n') {
        n++;
        start = at + 1;
      }
    // Once it’s there twice, a match past NEAR lines below can’t be the one.
    if (++found > 1 && n > line + NEAR) break;
    const col = k - start + 1;
    const here = { line: n, col, endLine: n + inside.length - 1, endCol: (inside.length === 1 ? col - 1 : 0) + (inside.at(-1) ?? '').length };
    first ??= here;
    if (Math.abs(n - line) <= NEAR && (!best || Math.abs(n - line) < Math.abs(best.line - line))) best = here;
  }
  return found === 1 ? first : best;
}

/**
 * The 1-based line of lines whose text is exactly text, by findQuote’s rule (#2213): the one line, wherever it is, or
 * the nearest to line within NEAR when there’s more than one; null when none is.
 * @param {string[]} lines @param {string} text @param {number} line
 */
export function findLine(lines, text, line) {
  let first = -1;
  let best = -1;
  let found = 0;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] !== text) continue;
    if (++found > 1 && i + 1 > line + NEAR) break;
    if (first < 0) first = i;
    if (Math.abs(i + 1 - line) <= NEAR && (best < 0 || Math.abs(i + 1 - line) < Math.abs(best + 1 - line))) best = i;
  }
  const at = found === 1 ? first : best;
  return at < 0 ? null : at + 1;
}

/** The most an outdated thread keeps of the text it was on (#2213, designs/review-experience.md, decision 9). */
export const EXCERPT_MAX = 1000;
/** The lines an excerpt keeps on each side of a thread’s own. */
const AROUND = 2;

/**
 * What an outdated thread keeps of the text it was on (#2213): its lines from line to endLine, and AROUND lines on each
 * side, within EXCERPT_MAX characters. Its own lines come first; what’s left is shared by the lines around them, the
 * nearest characters kept.
 * @param {string[]} lines  the text it was on @param {number} line @param {number} endLine
 */
export function excerptOf(lines, line, endLine) {
  if (line > lines.length) return '';
  const own = cutText(lines.slice(line - 1, endLine).join('\n'), EXCERPT_MAX);
  const above = lines.slice(Math.max(0, line - 1 - AROUND), line - 1).join('\n');
  const below = lines.slice(endLine, endLine + AROUND).join('\n');
  const hasAbove = line > 1;
  const hasBelow = endLine < lines.length;
  const room = EXCERPT_MAX - own.length - Number(hasAbove) - Number(hasBelow);
  if (room <= 0) return own;
  const tail = Math.min(below.length, Math.max(Math.floor(room / 2), room - above.length));
  const head = Math.min(above.length, room - tail);
  return `${hasAbove ? `${above.slice(above.length - head)}\n` : ''}${own}${hasBelow ? `\n${below.slice(0, tail)}` : ''}`;
}

/** A line diff (longest common subsequence), good enough for documents up to a few thousand lines. */
export function diffLines(a, b) {
  const n = a.length,
    m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0,
    j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ t: b[j], kind: 'same', n: j + 1, o: i + 1 });
      i++;
      j++;
    } else if (L[i + 1][j] >= L[i][j + 1]) {
      out.push({ t: a[i], kind: 'del', o: i + 1 });
      i++;
    } else {
      out.push({ t: b[j], kind: 'add', n: j + 1 });
      j++;
    }
  }
  while (i < n) {
    out.push({ t: a[i], kind: 'del', o: i + 1 });
    i++;
  }
  while (j < m) {
    out.push({ t: b[j], kind: 'add', n: j + 1 });
    j++;
  }
  // Group each run of removals before its additions, the way people read a diff.
  return out;
}
