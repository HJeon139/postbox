// A review’s pages (designs/architecture/review-threads.md, “Pages”), found in its index: which threads or comments are
// on each, and where their words are in the journal. A page is the next ones below its cursor, so a thread that changes
// meanwhile is never an error. What a page reads is the same however long the review is.

/**
 * @typedef {import('./review-index.mjs').ReviewIndex} ReviewIndex
 * @typedef {import('./review-index.mjs').Thread} Thread
 * @typedef {import('./review-index.mjs').Span} Span
 */
/**
 * A page before its words are read: each entry’s comments are spans until then. next is the cursor of the page after
 * it, or null on the last. @typedef {{ entries: any[], next: number | null }} Found
 */

/** How many of each are on a page. */
export const PAGE = Object.freeze({ open: 20, finished: 50, comments: 50 });

/** A page’s cursor, or first for the first page. @param {number | undefined} value @param {number} first */
function cursor(value, first) {
  if (value === undefined) return first;
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('There’s no such page: its cursor isn’t one Postbox gave.');
  return value;
}

/**
 * The open and addressed threads, newest first: all, those on a range of lines, or one starter’s.
 * @param {ReviewIndex} index @param {{ before?: number, lines?: [from: number, to: number], last?: number, by?: string }} [which]  before: a cursor;
 *   last: the draft’s last line, where a thread whose text went and whose line is past it is shown
 * @returns {Found}
 */
export function openThreads(index, { before, lines, last = Number.POSITIVE_INFINITY, by } = {}) {
  const on = (/** @type {Thread} */ { place }) => !lines || (Math.min(place.line, last) <= lines[1] && (place.endLine ?? place.line) >= lines[0]);
  return threadsBelow(index, index.open, PAGE.open, before, (t) => (by === undefined || t.by === by) && on(t));
}

/** The finished and deleted threads started on one revision, newest first. @param {ReviewIndex} index @param {number} revision @param {{ before?: number }} [which] */
export const finishedThreads = (index, revision, { before } = {}) =>
  threadsBelow(index, index.finished.get(revision) ?? NONE, PAGE.finished, before, () => true);

/** @param {ReviewIndex} index @param {Map<string, Thread>} list  one of its lists @param {number} size @param {number | undefined} before @param {(t: Thread) => boolean} fits @returns {Found} */
function threadsBelow(index, list, size, before, fits) {
  const { threads, next } = keysBelow(index, list, size, before, fits);
  return { entries: threads.map(shown), next };
}

/** A list with nothing in it, for a revision none was started on. @type {Map<string, Thread>} */
const NONE = new Map();

/**
 * The threads of one of an index’s lists below a key, newest first, and the key of the page after them, or null on the
 * last. It looks at the page’s threads from the list’s newest end (KeyOrder), not at the whole list.
 * @param {ReviewIndex} index @param {Map<string, Thread>} list @param {number} size @param {number | undefined} before
 * @param {(t: Thread) => boolean} [fits] @returns {{ threads: Thread[], next: number | null }}
 */
export function keysBelow(index, list, size, before, fits = () => true) {
  const below = cursor(before, Number.POSITIVE_INFINITY);
  if (!list.size) return { threads: [], next: null };
  return index.orderOf(list).below(below, size, fits);
}

/** A thread as a page has it: its first comment and its newest two, and none of a deleted one. @param {Thread} thread */
function shown({ id, by, started, status, place, on, old, comments }) {
  const thread = { id, by, started, status, place, on, old, count: comments.length };
  if (status === 'deleted') return { ...thread, old: null, comments: [] };
  return { ...thread, comments: comments.filter((_c, i) => i === 0 || i >= comments.length - 2) };
}

const spanOf = (/** @type {Span} */ { at, length }) => ({ at, length });

/** A thread’s comments, newest first; none of a deleted one, or one there isn’t. @param {ReviewIndex} index @param {string} threadId @param {{ before?: number }} [which]  before: a comment’s number, from 0 @returns {Found} */
export function threadComments(index, threadId, { before } = {}) {
  const below = cursor(before, Number.POSITIVE_INFINITY);
  const thread = index.threads.get(threadId);
  if (!thread || thread.status === 'deleted') return { entries: [], next: null };
  const end = Math.min(below, thread.comments.length);
  const start = Math.max(0, end - PAGE.comments);
  return { entries: thread.comments.slice(start, end).reverse().map(spanOf), next: start || null };
}

/**
 * The comments of one send, in the order sent: those in the bytes of the journal it filled, which nothing lost moves.
 * Each names its thread. One in a thread deleted since is there too, marked deleted: only the review’s author may be
 * given its words, since it hears what it hadn’t read. Bytes the journal doesn’t have, or that start or end inside a
 * comment, are no send’s.
 * @param {ReviewIndex} index @param {[from: number, to: number]} bytes @param {{ after?: number }} [which]  after: how many came before
 * @returns {Found}
 */
export function sentComments(index, [from, to], { after } = {}) {
  const skip = cursor(after, 0);
  const first = firstFrom(index.comments, from);
  const end = firstFrom(index.comments, to);
  const endOf = (/** @type {Span | undefined} */ comment) => (comment ? comment.at + comment.length + 1 : 0);
  if (to > index.size || endOf(index.comments[first - 1]) > from || endOf(index.comments[end - 1]) > to) return { entries: [], next: null };
  const start = Math.min(first + skip, end);
  const stop = Math.min(start + PAGE.comments, end);
  const entries = index.comments.slice(start, stop).map(({ thread, ...span }) => ({
    ...span,
    threadId: thread.id,
    ...(thread.status === 'deleted' ? { deleted: true } : {}),
  }));
  return { entries, next: stop < end ? stop - first : null };
}

/** The place in the list of the first comment at or past a byte. @param {Span[]} comments @param {number} at */
function firstFrom(comments, at) {
  let low = 0;
  let high = comments.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (comments[middle].at < at) low = middle + 1;
    else high = middle;
  }
  return low;
}
