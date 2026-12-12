// Where a review comment’s text is: its lines, its quote in a text (#179), and the excerpt an outdated thread keeps
// (#2213). Pure, so the browser, the server and the tests share it.

import { cutText, partEnd } from './text-parts.mjs';

export const splitLines = (src) => String(src ?? '').split(/\r\n?|\n/);

/** How far from its line a comment follows text that’s there more than once (#2213). */
export const NEAR = 20;

/**
 * Finds quotes in a text, by the rule a comment follows its text by (#2213, designs/review-experience.md, “Threads”):
 * the one match, wherever it is, so a moved paragraph keeps its comments; more than one, the nearest to line, and on it
 * to col, if it’s within NEAR lines, so a common quote doesn’t land on a match far from its line. The place found is an
 * anchor (1-based lines and columns, endCol its last character’s), or null. Matches may overlap (“aa” in “aaa” is there
 * twice), which only makes it stricter. Past the first two matches, only the lines within NEAR are searched.
 * @param {string} text
 * @returns {(quote: string, line: number, col?: number) => { line: number, col: number, endLine: number, endCol: number } | null}
 */
export function quoteFinder(text) {
  const t = text.replace(/\r\n?/g, '\n');
  /** @type {number[]} where each line starts */
  const starts = [0];
  for (let k = t.indexOf('\n'); k > -1; k = t.indexOf('\n', k + 1)) starts.push(k + 1);
  /** @type {string | undefined} the text reversed, once a quote needs it */
  let back;
  /** The 1-based line a character is on. @param {number} at */
  const lineAt = (at) => {
    let lo = 0;
    let hi = starts.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (starts[mid] <= at) lo = mid;
      else hi = mid;
    }
    return lo + 1;
  };
  return (quote, line, col = 1) => {
    const q = quote.replace(/\r\n?/g, '\n');
    const first = q ? t.indexOf(q) : -1;
    if (first < 0) return null;
    let at = first;
    if (t.indexOf(q, first + 1) > -1) {
      // There more than once: the nearest is the last one before where it was, or the first one from there on.
      const on = Math.min(Math.max(line, 1), starts.length);
      const was = starts[on - 1] + (on === line ? col - 1 : 0);
      const far = (/** @type {number} */ k) => (k < 0 ? Number.POSITIVE_INFINITY : Math.abs(lineAt(k) - line));
      const [top, end] = [starts[Math.max(on - 1 - NEAR, 0)], (starts[on + NEAR] ?? t.length) + q.length];
      const ahead = t.slice(was, end).indexOf(q);
      const after = ahead < 0 ? -1 : was + ahead;
      // Searched forward in the text reversed: lastIndexOf reads the whole quote again at every character of a run like it.
      back ??= reversed(t);
      const to = Math.min(was - 1 + q.length, t.length);
      const behind = back.slice(t.length - to, t.length - top).indexOf(reversed(q));
      const before = behind < 0 ? -1 : to - behind - q.length;
      const nearer = far(after) < far(before) || (far(after) === far(before) && after > -1 && after - was < was - before);
      at = nearer ? after : before;
      if (far(at) > NEAR) return null;
    }
    const start = lineAt(at);
    const inside = q.split('\n');
    const from = at - starts[start - 1] + 1;
    return { line: start, col: from, endLine: start + inside.length - 1, endCol: (inside.length === 1 ? from - 1 : 0) + (inside.at(-1) ?? '').length };
  };
}

/** A text’s characters in the other order. @param {string} text */
const reversed = (text) => text.split('').reverse().join('');

/** Where one quote is in a text (quoteFinder). @param {string} text @param {string} quote @param {number} line */
export const findQuote = (text, quote, line) => quoteFinder(text)(quote, line);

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
