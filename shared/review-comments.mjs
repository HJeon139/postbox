// One shape for a review comment, whoever writes it (#179, #133): the person’s, sent with their verdict, and an
// agent’s on another agent’s draft. Its anchor is a line, or a selection on lines and columns with the text it quotes,
// as the W3C Web Annotation model pairs a position with a quote (www.w3.org/TR/annotation-model/#selectors): positions
// go stale when the text changes, and the quote finds the place again. An app review’s comment names a part of the
// app, or a region the person marked on it (#856), and a reply names its thread. Pure, so the browser, the server and
// the tests share it.

import { HANDLE, PERSON, REVIEW_THREADS_BYTES, REVIEW_THREADS_MAX, REVIEW_THREADS_OPEN } from './limits.mjs';
import { REGION, regionError, regionNameError, regionText } from './review-regions.mjs';
import { described, id, int, obj, str } from './schema.mjs';
import { cutText } from './text-parts.mjs';

export { underLine } from './review-regions.mjs';

/** The longest quote a comment keeps; a longer selection is cut to it. */
export const QUOTE_MAX = 2000;
/** The longest comment, as a review thread’s comments are (catalog.mjs). */
export const COMMENT_MAX = 4000;
/** The most comments one review_block call carries, and the verdicts it can give (server/review-comments.mjs). */
export const MAX_COMMENTS = 50;
export const VERDICTS = ['comment', 'approve', 'request_changes'];

/**
 * A thread’s status once its text is gone after a revision (#2213): it’s on no text of the draft, and keeps the place
 * it had on the revision its outdated field names, with an excerpt of that text. A resolved thread whose text is gone
 * stays resolved, with the same field.
 */
export const OUTDATED = 'outdated';
/**
 * A thread’s status once the review’s agent resolved it and someone else started it (#2216): done for the agent’s
 * progress, and settled, resolved or reopened, by its starter at its re-review, or by the person.
 */
export const ADDRESSED = 'addressed';
/**
 * Whether a thread has finished with its text gone: outdated, or resolved then. A reply reopens either
 * (server/review-reopen.mjs), and Reopen a resolved one; open again off the draft, it’s settled as any open thread. @param {any} t
 */
export const hasLeft = (t) => Boolean(t.outdated) && t.status !== 'open' && t.status !== ADDRESSED;
/** Whether an agent started a thread: its first comment is the agent’s. @param {any} t @param {string} handle */
export const startedBy = (t, handle) => t.comments[0]?.author === `@${handle}`;

// How the person’s comments are stored in a review’s threads (#1143): only their answer writes it.
export { PERSON };
/** A comment’s author as people and agents read it: You, or an agent’s @handle. @param {string} author */
export const authorName = (author) => (author === PERSON ? 'You' : author);
/**
 * The catalog’s rule for a review thread comment’s author (#1143): PERSON or an agent’s @handle, so no other name
 * reads as the person’s, such as “You”, or as no one’s. Only the person’s answer writes PERSON: show_block refuses it.
 * The page shows a handle without its @, so @you, in any case, would read as the person too.
 * @type {import('./schema.mjs').Rule}
 */
export const author = described(
  (v, path, errs) => {
    const handle = typeof v === 'string' && v[0] === '@' ? v.slice(1) : '';
    const ok = v === PERSON || (HANDLE.test(handle) && handle.toLowerCase() !== PERSON);
    if (!ok) errs.push(`${path} must be an agent’s @handle, such as @critic.`);
  },
  // What an agent may write: an @handle, which the check above reads with HANDLE. Only the person’s answer writes
  // PERSON, and show_block refuses it.
  { type: 'string', pattern: '^@' },
);

const ENCODER = new TextEncoder();
/** What the agent can do about a review past its bounds (threadsError), and what the person can, by the review’s agent. */
const AGENT_NEXT = { open: 'resolve some, or show a new review block with the text so far.', fresh: 'show a new review block with the text so far.' };
/** @param {string} handle */
export const personNext = (handle) => ({
  open: `resolve the ones that are handled, or ask @${handle} to show a new review block, and comment there.`,
  fresh: `ask @${handle} to show a new review block with the text so far, and comment there.`,
});

/** How much of its bounds a review’s threads take: how many, how many open, and their comments’ text in UTF-8. One pass. @param {any[]} threads */
export function tallyOf(threads) {
  const tally = { threads: threads.length, open: 0, bytes: 0 };
  for (const t of threads) {
    if (t?.status === 'open') tally.open++;
    tally.bytes += wordsBytes((Array.isArray(t?.comments) ? t.comments : []).map((/** @type {any} */ c) => c?.text));
  }
  return tally;
}
/** @param {unknown[]} texts */
export const wordsBytes = (texts) => texts.reduce((/** @type {number} */ n, text) => n + (typeof text === 'string' ? ENCODER.encode(text).length : 0), 0);

/**
 * Why a review’s threads are past their bounds (#1143): more than REVIEW_THREADS_OPEN open (only open ones count, so
 * resolving one frees its place), more than REVIEW_THREADS_MAX in all, or more than REVIEW_THREADS_BYTES of comment text.
 * next says what to do: the agent’s by default, or personNext for the person, who can resolve a thread (#2215) but not show a block.
 * @param {{ threads: number, open: number, bytes: number }} tally @param {{ open: string, fresh: string }} [next] @returns {string[]}
 */
export function boundsErrors({ threads, open, bytes }, next = AGENT_NEXT) {
  if (threads > REVIEW_THREADS_MAX) return [`A review holds up to ${REVIEW_THREADS_MAX.toLocaleString('en-US')} threads, open and resolved: ${next.fresh}`];
  return [
    ...(bytes > REVIEW_THREADS_BYTES ? [`A review’s threads hold up to ${REVIEW_THREADS_BYTES / 1024 / 1024} MB of comment text: ${next.fresh}`] : []),
    ...(open > REVIEW_THREADS_OPEN ? [`A review has up to ${REVIEW_THREADS_OPEN} open threads: ${next.open}`] : []),
  ];
}

/**
 * Adds to errs why a review’s threads are past their bounds (boundsErrors).
 * @param {unknown} threads  a review’s threads, checked as a list by the catalog @param {string[]} errs
 * @param {{ open: string, fresh: string }} [next]
 */
export function threadsError(threads, errs, next) {
  if (Array.isArray(threads)) errs.push(...boundsErrors(tallyOf(threads), next));
}

/**
 * Where a comment is: line alone, or a selection from line, col to endLine, endCol (both 1-based, endCol the column
 * of its last character) with the text it quotes.
 */
export const ANCHOR = {
  line: int({ min: 1, max: 200000 }),
  col: int({ min: 1, max: 100000 }),
  endLine: int({ min: 1, max: 200000 }),
  endCol: int({ min: 1, max: 100000 }),
  quote: str({ min: 1, max: QUOTE_MAX }),
};

const COMMENT = { ...ANCHOR, anchor: str({ min: 1, max: 80 }), region: REGION, threadId: id(), text: str({ min: 1, max: COMMENT_MAX }) };

/**
 * Why a comment’s or thread’s selection isn’t one, or null: col, endLine, endCol and quote come together, on a line,
 * and it ends after it starts.
 * @param {Record<string, any>} c
 */
export function anchorError(c) {
  const range = ['col', 'endLine', 'endCol', 'quote'].filter((k) => c[k] !== undefined);
  if (!range.length) return null;
  if (range.length < 4 || c.line === undefined) return 'a comment on a selection needs line, col, endLine, endCol and quote.';
  if (c.endLine < c.line || (c.endLine === c.line && c.endCol < c.col)) return 'a selection’s end (endLine, endCol) comes after its start (line, col).';
  return null;
}

/**
 * What’s wrong with one comment, as sentences that say what to fix; empty when it’s fine.
 * @param {unknown} c @param {string} path  how the sentences name it, such as comments[0]
 * @returns {string[]}
 */
export function commentErrors(c, path) {
  /** @type {string[]} */
  const errs = [];
  obj(COMMENT, ['text'])(c, path, errs);
  if (errs.length) return errs;
  const x = /** @type {Record<string, any>} */ (c);
  if (!x.text.trim()) return [`${path}.text is empty.`];
  if (x.line === undefined && x.anchor === undefined && x.threadId === undefined) return [`${path} needs a line, an anchor or a thread.`];
  const why = anchorError(x) ?? regionError(x) ?? regionNameError(x);
  return why ? [`${path}: ${why}`] : [];
}

/**
 * Where a comment points, as an agent reads it: “line 12, col 5–23 “the quoted text””, a line, a part of an app, a
 * region of it (“region 1” (x 120, y 90, 200 × 45 px, on v3, in a 1000 × 300 px frame), with what the app had there), or
 * the thread it answers.
 * @param {Record<string, any>} c
 */
export function commentAt(c) {
  if (c.line != null && c.col != null) {
    const where = c.endLine === c.line ? `line ${c.line}, col ${c.col}–${c.endCol}` : `line ${c.line}, col ${c.col} to line ${c.endLine}, col ${c.endCol}`;
    return `${where} “${c.quote}”`;
  }
  if (c.anchor != null && c.region != null) return `“${c.anchor}” (${regionText(c.region)})`;
  return c.line != null ? `line ${c.line}` : c.anchor != null ? `“${c.anchor}”` : c.threadId != null ? `thread ${c.threadId}` : 'the draft';
}

/**
 * The anchor of a selection from start to end, points in the source as { n, c }: a 1-based line and a 0-based offset,
 * end exclusive. Ends at a line’s edge move inside the text, and a quote past QUOTE_MAX is cut there. null when it
 * holds no text.
 * @param {string[]} lines @param {{ n: number, c: number }} start @param {{ n: number, c: number }} end
 * @returns {{ line: number, col: number, endLine: number, endCol: number, quote: string } | null}
 */
export function anchorOf(lines, start, end) {
  let s = { ...start };
  let e = { ...end };
  while (s.n < e.n && s.c >= (lines[s.n - 1] ?? '').length) s = { n: s.n + 1, c: 0 };
  while (e.n > s.n && e.c === 0) e = { n: e.n - 1, c: (lines[e.n - 2] ?? '').length };
  if (e.n < s.n || (e.n === s.n && e.c <= s.c)) return null;
  const a = { line: s.n, col: s.c + 1, endLine: e.n, endCol: e.c };
  let quote = quoteOf(lines, a);
  if (!quote.trim()) return null;
  if (quote.length > QUOTE_MAX) {
    quote = cutText(quote, QUOTE_MAX).replace(/\n+$/, '');
    const cut = quote.split('\n');
    a.endLine = a.line + cut.length - 1;
    a.endCol = (cut.length === 1 ? s.c : 0) + (cut.at(-1) ?? '').length;
  }
  return { ...a, quote };
}

/**
 * The source text an anchor covers. @param {string[]} lines
 * @param {{ line: number, col: number, endLine: number, endCol: number }} a
 */
export function quoteOf(lines, a) {
  const out = [];
  for (let n = a.line; n <= a.endLine; n++) {
    const t = lines[n - 1] ?? '';
    out.push(t.slice(n === a.line ? a.col - 1 : 0, n === a.endLine ? a.endCol : t.length));
  }
  return out.join('\n');
}

/**
 * Where each character of a run’s rendered text came from in its source, or null. Rendering a run only drops
 * characters (emphasis marks, a link’s address, a code span’s ticks, escapes), so its text is a subsequence of its
 * source, matched in order. Drawn math isn’t, so it has none.
 * @param {string} text @param {string} src
 */
function sourceIndexes(text, src) {
  const at = [];
  let j = 0;
  for (let i = 0; i < text.length; i++, j++) {
    while (j < src.length && src[j] !== text[i]) j++;
    if (j === src.length) return null;
    at.push(j);
  }
  return at;
}

/**
 * Where offset k of a run’s rendered text falls in the run’s source (#179). A start is its character’s place, and an
 * end the place after the character before it, so a selection takes none of the marks around it. A run whose text
 * isn’t in its source snaps to its edges.
 * @param {string} text @param {string} src @param {number} k @param {'start' | 'end'} side
 */
export function toSource(text, src, k, side) {
  const at = sourceIndexes(text, src);
  if (!at) return (side === 'start' ? k >= text.length : k > 0) ? src.length : 0;
  if (side === 'start') return k < at.length ? at[k] : src.length;
  return k > 0 ? at[k - 1] + 1 : 0;
}

/**
 * The inverse of toSource: the offset in a run’s rendered text of place p in its source.
 * @param {string} text @param {string} src @param {number} p @param {'start' | 'end'} side
 */
export function toText(text, src, p, side) {
  const at = sourceIndexes(text, src);
  if (!at) return (side === 'start' ? p >= src.length : p > 0) ? text.length : 0;
  return at.filter((x) => x < p).length;
}
