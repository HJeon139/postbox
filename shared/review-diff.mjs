// The line diff a review block draws a revision with, and how draft comments follow their lines into the next text
// (#123). Moved out of app/js/blocks.mjs. Pure, so the browser and the tests share it.

import { cutText, partEnd } from './text-parts.mjs';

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
 * The rule a comment follows its text by (#2213), over its matches in order of line: the one match, wherever it is,
 * so a moved paragraph keeps its comments; more than one, the nearest to line if it’s within NEAR lines of it, so a
 * common quote doesn’t land on a match far from its line. (A match found once is followed however far, the rule
 * decided in designs/review-experience.md, “Threads”.) offer(at, value) takes each match and says whether a later one
 * could still count; chosen() is the value picked, or null.
 * @template T @param {number} line
 */
function nearestOf(line) {
  /** @type {T | null} */
  let first = null;
  /** @type {{ at: number, value: T } | null} */
  let best = null;
  let found = 0;
  return {
    /** @param {number} at  the match’s line @param {T} value */
    offer(at, value) {
      // Once it’s there twice, a match past NEAR lines below can’t be the one.
      if (++found > 1 && at > line + NEAR) return false;
      first ??= value;
      if (Math.abs(at - line) <= NEAR && (!best || Math.abs(at - line) < Math.abs(best.at - line))) best = { at, value };
      return true;
    },
    chosen: () => (found === 1 ? first : (best?.value ?? null)),
  };
}

/**
 * Where quote is in text, as an anchor (1-based lines and columns, endCol its last character’s), or null, by
 * nearestOf’s rule. Matches may overlap (“aa” in “aaa” is there twice), which only makes it stricter. One pass over the
 * text, so a server can run it on a long draft.
 * @param {string} text @param {string} quote @param {number} line
 * @returns {{ line: number, col: number, endLine: number, endCol: number } | null}
 */
export function findQuote(text, quote, line) {
  const t = text.replace(/\r\n?/g, '\n');
  const q = quote.replace(/\r\n?/g, '\n');
  if (!q) return null;
  const inside = q.split('\n');
  /** @type {ReturnType<typeof nearestOf<{ line: number, col: number, endLine: number, endCol: number }>>} */
  const pick = nearestOf(line);
  let n = 1;
  let start = 0;
  let at = 0;
  for (let k = t.indexOf(q); k > -1; k = t.indexOf(q, k + 1)) {
    for (; at < k; at++)
      if (t[at] === '\n') {
        n++;
        start = at + 1;
      }
    const col = k - start + 1;
    const here = { line: n, col, endLine: n + inside.length - 1, endCol: (inside.length === 1 ? col - 1 : 0) + (inside.at(-1) ?? '').length };
    if (!pick.offer(n, here)) break;
  }
  return pick.chosen();
}

/**
 * The 1-based line of lines whose text is exactly text, by nearestOf’s rule, or null.
 * @param {string[]} lines @param {string} text @param {number} line
 */
export function findLine(lines, text, line) {
  /** @type {ReturnType<typeof nearestOf<number>>} */
  const pick = nearestOf(line);
  for (let i = 0; i < lines.length; i++) if (lines[i] === text && !pick.offer(i + 1, i + 1)) break;
  return pick.chosen();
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
  // A thread placed past the text’s end (stored on a line the text no longer has) keeps the text’s end.
  if (line > lines.length) return lines.length ? excerptOf(lines, lines.length, lines.length) : '';
  const own = cutText(lines.slice(line - 1, endLine).join('\n'), EXCERPT_MAX);
  const above = lines.slice(Math.max(0, line - 1 - AROUND), line - 1).join('\n');
  const below = lines.slice(endLine, endLine + AROUND).join('\n');
  const hasAbove = line > 1;
  const hasBelow = endLine < lines.length;
  const room = EXCERPT_MAX - own.length - Number(hasAbove) - Number(hasBelow);
  if (room <= 0) return own;
  const tail = Math.min(below.length, Math.max(Math.floor(room / 2), room - above.length));
  const head = Math.min(above.length, room - tail);
  // Each side cut at a whole character (partEnd’s rule), never inside a surrogate pair.
  const from = above.length - head;
  const start = /[\uDC00-\uDFFF]/.test(above[from] ?? '') ? from + 1 : from;
  return `${hasAbove ? `${above.slice(start)}\n` : ''}${own}${hasBelow ? `\n${below.slice(0, partEnd(below, tail))}` : ''}`;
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
