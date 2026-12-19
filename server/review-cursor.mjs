// A review page’s cursor (#2217, designs/architecture/review-threads.md, “Pages”): which list it reads, of which review,
// and where in it. The server makes each one, the page and agents only send it back, so a cursor that isn’t one of
// these, or names another review, is refused before anything is read.

/**
 * A list a page is of: the draft’s threads (the open and addressed ones, then those finished that were started on the
 * revision now), one older revision’s finished threads, one thread’s comments, or one thread as it is now.
 * @typedef {{ kind: 'draft', phase: 'open' | 'finished', before?: number }
 *   | { kind: 'revision', revision: number, before?: number }
 *   | { kind: 'comments', threadId: string, before?: number }
 *   | { kind: 'thread', threadId: string }} Cursor
 */

/** The longest cursor taken: a thread’s id is at most 100 characters, and the rest a few numbers. */
const LONGEST = 400;

/** A refused cursor: nothing was read. Why, when the cursor was one Postbox gave. */
export class NoPage extends Error {
  /** @param {string} [why] */
  constructor(why = 'There’s no such page of this review: send a cursor exactly as Postbox gave it, for this review.') {
    super(why);
    this.name = 'NoPage';
  }
}

/** @param {string} itemId @param {Cursor} c @returns {string} */
export function cursorText(itemId, c) {
  const before = c.kind === 'thread' ? null : (c.before ?? null);
  return Buffer.from(JSON.stringify([itemId, c.kind, whereIn(c), before])).toString('base64url');
}

/** What in its kind of list a cursor names: the draft’s phase, the revision, or the thread. @param {Cursor} c */
function whereIn(c) {
  if (c.kind === 'draft') return c.phase;
  if (c.kind === 'revision') return c.revision;
  return c.threadId;
}

const isCount = (/** @type {unknown} */ n) => Number.isSafeInteger(n) && /** @type {number} */ (n) >= 0;

/**
 * The cursor a text names, for one review; NoPage for anything else. No cursor is the draft’s first page.
 * @param {string} itemId @param {unknown} text @returns {Cursor}
 */
export function cursorOf(itemId, text) {
  if (text === undefined || text === null || text === '') return { kind: 'draft', phase: 'open' };
  if (typeof text !== 'string' || text.length > LONGEST || !/^[A-Za-z0-9_-]+$/.test(text)) throw new NoPage();
  /** @type {unknown} */
  let parts;
  try {
    parts = JSON.parse(Buffer.from(text, 'base64url').toString('utf8'));
  } catch {
    throw new NoPage(); // not one Postbox made
  }
  if (!Array.isArray(parts) || parts.length !== 4 || parts[0] !== itemId) throw new NoPage();
  const [, kind, where, before] = parts;
  if (before !== null && !isCount(before)) throw new NoPage();
  const below = before === null ? {} : { before };
  if (kind === 'draft' && (where === 'open' || where === 'finished')) return { kind, phase: where, ...below };
  if (kind === 'revision' && Number.isSafeInteger(where) && where >= 1) return { kind, revision: where, ...below };
  if (kind === 'comments' && typeof where === 'string' && where) return { kind, threadId: where, ...below };
  if (kind === 'thread' && typeof where === 'string' && where && before === null) return { kind, threadId: where };
  throw new NoPage();
}
