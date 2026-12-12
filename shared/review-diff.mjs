// Where a review comment’s text is: its lines, its quote in a text (#179), and the excerpt an outdated thread keeps
// (#2213). Pure, so the browser, the server and the tests share it.

import { cutText, partEnd } from './text-parts.mjs';

export const splitLines = (src) => String(src ?? '').split(/\r\n?|\n/);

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

/** The most an outdated thread keeps of the text it was on (#2213, designs/review-experience.md, decision 9). */
export const EXCERPT_MAX = 1000;
/** The lines an excerpt keeps on each side of a thread’s own. */
const AROUND = 2;

/**
 * What an outdated thread keeps of the text it was on (#2213): its lines from line to endLine, and AROUND lines on each
 * side, within EXCERPT_MAX characters. Its own lines come first; what’s left is shared by the lines around them, the
 * nearest characters kept. row is which of its lines, from 0, is the thread’s first, since the lines above may be cut.
 * @param {string[]} lines  the text it was on @param {number} line @param {number} endLine
 */
export function excerptOf(lines, line, endLine) {
  // A thread placed past the text’s end (stored on a line the text no longer has) keeps the text’s end.
  if (line > lines.length) return lines.length ? excerptOf(lines, lines.length, lines.length) : { excerpt: '', row: 0 };
  const own = cutText(lines.slice(line - 1, endLine).join('\n'), EXCERPT_MAX);
  const above = lines.slice(Math.max(0, line - 1 - AROUND), line - 1).join('\n');
  const below = lines.slice(endLine, endLine + AROUND).join('\n');
  const hasAbove = line > 1;
  const hasBelow = endLine < lines.length;
  const room = EXCERPT_MAX - own.length - Number(hasAbove) - Number(hasBelow);
  if (room <= 0) return { excerpt: own, row: 0 };
  const tail = Math.min(below.length, Math.max(Math.floor(room / 2), room - above.length));
  const head = Math.min(above.length, room - tail);
  // Each side cut at a whole character (partEnd’s rule), never inside a surrogate pair.
  const from = above.length - head;
  const start = /[\uDC00-\uDFFF]/.test(above[from] ?? '') ? from + 1 : from;
  const before = hasAbove ? `${above.slice(start)}\n` : '';
  return { excerpt: `${before}${own}${hasBelow ? `\n${below.slice(0, partEnd(below, tail))}` : ''}`, row: before.split('\n').length - 1 };
}
