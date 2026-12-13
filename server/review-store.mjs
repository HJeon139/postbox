// The store of a review’s threads and comments (#2217, designs/architecture/review-threads.md): one append-only file a
// review, its journal, and an index in memory made from it on the first use after a load. Every change of a review takes
// its turn in one queue: its lines are written and synced, then one event names them by raising the size its item keeps.
// So a change is whole or absent: bytes past that size were never named, and the next write goes over them.
//
// The event is emitted, not committed: store.pending sees a held emit, never a commit in flight, so the next change is
// always decided on this one (server/store-held.mjs). Nothing uses this yet: #2217’s next pull requests move today’s comments here.

import { reviewFolder } from './review-folders.mjs';
import { ReviewIndex } from './review-index.mjs';
import { journalRows, readJournal, readSpans, writeJournal } from './review-journal.mjs';

/**
 * @typedef {import('./review-index.mjs').Line} Line
 * @typedef {import('./review-index.mjs').Run} Run
 * @typedef {import('./review-pages.mjs').Found} Found
 */
/**
 * What a change decides from: the index, the item with what’s held, and what each revision after one kept, in order up
 * to another, or null when the journal lost one. Its patch is of the item’s other keys. sent() runs once the change is in, in the same tick.
 * @typedef {{ index: ReviewIndex, item: any, keptSince: (after: number, to: number) => Promise<Run[][] | null> }} Review
 * @typedef {{ lines: Line[], patch?: Record<string, any>, sent?: () => void }} Decision
 */

export class ReviewStore {
  /** The last change of each review, which the next waits for. One queue outlives a Retry, so a late write ends before the next begins. @type {Map<string, Promise<void>>} */
  #queues = new Map();
  /** Each review’s index, for the store’s epoch. @type {Map<string, Promise<ReviewIndex>>} */
  #indexes = new Map();
  #epoch = '';
  /** How many changes were ever sent. */
  #changes = 0;

  /** @param {import('./store.mjs').Store} store */
  constructor(store) {
    this.store = store;
  }

  /**
   * Makes one change of a review, after those before it. decide gives what to write, from the review as they left it, or
   * null for nothing. @param {string} threadId @param {string} itemId
   * @param {(review: Review) => Decision | null | Promise<Decision | null>} decide
   * @returns {Promise<[from: number, to: number] | null>}  the bytes its lines fill; rejects, with nothing changed, when it’s refused
   */
  change(threadId, itemId, decide) {
    this.#changes++;
    const key = keyOf(threadId, itemId);
    const done = (this.#queues.get(key) ?? Promise.resolve()).then(() => this.#change(threadId, itemId, decide));
    const ended = done.then(
      () => {},
      () => {}, // its caller hears it
    );
    this.#queues.set(key, ended);
    return done;
  }

  /** Waits for every change under way, and any sent meanwhile: before the store closes, so none writes to a folder another Postbox has. */
  async settled() {
    for (let seen = -1; seen !== this.#changes; ) {
      seen = this.#changes;
      await Promise.all(this.#queues.values());
    }
  }

  /**
   * A page of a review, with its words. find picks it from the index (server/review-pages.mjs). A Retry while its words
   * are read may have put others where they were, so it’s found again.
   * @param {string} threadId @param {string} itemId @param {(index: ReviewIndex) => Found} find @returns {Promise<Found>}
   */
  async page(threadId, itemId, find) {
    for (;;) {
      const { epoch } = this.store;
      try {
        const page = await this.#read(threadId, itemId, find);
        if (this.store.epoch === epoch) return page;
      } catch (e) {
        if (this.store.epoch === epoch) throw e;
      }
    }
  }

  /** @param {string} threadId @param {string} itemId @param {(index: ReviewIndex) => Found} find @returns {Promise<Found>} */
  async #read(threadId, itemId, find) {
    const { entries, next } = find(await this.#index(threadId, itemId));
    const spans = entries.flatMap((e) => e.comments ?? [e]);
    const lines = await readSpans(this.store.io, this.#path(threadId, itemId), spans).catch((e) => {
      this.#indexes.delete(keyOf(threadId, itemId)); // damaged since: read again at the next use, which counts what’s lost
      throw e;
    });
    const words = lines.map(commentOf);
    const filled = entries.map(({ at: _at, length: _length, ...e }) =>
      e.comments ? { ...e, comments: words.splice(0, e.comments.length) } : { ...words.shift(), ...e },
    );
    return { entries: filled, next };
  }

  /** @param {string} threadId @param {string} itemId @param {(review: Review) => Decision | null | Promise<Decision | null>} decide */
  async #change(threadId, itemId, decide) {
    const { store } = this;
    const { epoch } = store;
    this.#mustTake(epoch, threadId, itemId);
    const index = await this.#index(threadId, itemId).catch(nothingChanged);
    const forget = () => this.#indexes.delete(keyOf(threadId, itemId));
    const keptSince = (/** @type {number} */ after, /** @type {number} */ to) => this.#keptSince(index, this.#path(threadId, itemId), after, to, forget);
    const decision = await decide({ index, item: store.pending.item(threadId, itemId), keptSince });
    if (!decision) return null;
    const { lines, patch, sent } = decision;
    this.#mustTake(epoch, threadId, itemId); // the store may have closed meanwhile, and then nothing is written
    const gap = Buffer.from(lines.length && index.torn ? '\n' : '');
    const from = index.size + gap.length;
    const rows = journalRows(lines, from);
    const bytes = Buffer.concat([gap, ...rows]);
    if (lines.length) await this.#write(threadId, itemId, index, bytes);
    // One tick from here: nothing comes between the check, the event, the index and who hears it.
    this.#mustTake(epoch, threadId, itemId);
    const review = { size: index.size + bytes.length, lines: index.lines + lines.length };
    store.emit('item.patch', { threadId, id: itemId, patch: { ...patch, review } });
    if (lines.length) index.append(lines, rows, from);
    sent?.();
    return /** @type {[number, number]} */ ([from, review.size]);
  }

  /** Writes bytes where the journal ends. After one that failed, the journal is read again. @param {string} threadId @param {string} itemId @param {ReviewIndex} index @param {Buffer} bytes */
  async #write(threadId, itemId, index, bytes) {
    await writeJournal(this.store.io, this.#path(threadId, itemId), bytes, index.size, index.isNew).catch((e) => {
      this.#indexes.delete(keyOf(threadId, itemId));
      nothingChanged(e);
    });
  }

  /** Refuses a change the store can’t take: it’s closed, it was loaded again since the change was decided, or the review is gone. @param {string} epoch @param {string} threadId @param {string} itemId */
  #mustTake(epoch, threadId, itemId) {
    const { store } = this;
    if (!store.writable || store.retiring) throw new Error(`Nothing was changed: ${store.cause?.message}`, { cause: store.cause });
    if (store.epoch !== epoch) throw new Error('Nothing was changed: Postbox read its data again meanwhile. Try again.');
    if (!store.pending.item(threadId, itemId)) throw new Error(GONE);
  }

  /** The review’s index, made on its first use since the last load. @param {string} threadId @param {string} itemId @returns {Promise<ReviewIndex>} */
  #index(threadId, itemId) {
    const item = this.store.pending.item(threadId, itemId);
    if (!item) return Promise.reject(new Error(GONE));
    if (this.#epoch !== this.store.epoch) this.#indexes.clear();
    this.#epoch = this.store.epoch;
    const key = keyOf(threadId, itemId);
    const made = this.#indexes.get(key) ?? this.#load(this.#path(threadId, itemId), item.review);
    this.#indexes.set(key, made);
    // One that can’t be read is tried again at the next use.
    made.catch(() => this.#indexes.get(key) === made && this.#indexes.delete(key));
    return made;
  }

  /** @param {string} path @param {{ size: number, lines: number } | undefined} review  what the item names of the journal, or nothing yet */
  async #load(path, { size, lines } = { size: 0, lines: 0 }) {
    const index = new ReviewIndex();
    const { torn, missing } = await readJournal(this.store.io, path, size, (line, span) => index.add(line, span));
    return Object.assign(index, { size, lines, torn, isNew: missing });
  }

  /** @param {ReviewIndex} index @param {string} path @param {number} after @param {number} to @param {() => void} forget  lets the index go @returns {Promise<Run[][] | null>} */
  async #keptSince(index, path, after, to, forget) {
    const spans = [];
    for (let r = after + 1; r <= to; r++) {
      const span = index.revisions.get(r);
      if (!span) return null;
      spans.push(span);
    }
    const lines = await readSpans(this.store.io, path, spans).catch((e) => {
      forget(); // damaged since: read again at the next use, as a page’s is
      return nothingChanged(e);
    });
    return lines.map((line) => line.kept);
  }

  /** @param {string} threadId @param {string} itemId @returns {string} */
  #path(threadId, itemId) {
    const path = reviewFolder(this.store, threadId, `${itemId}.jsonl`);
    if (!path) throw new Error('A review’s comments need a data folder.');
    return path;
  }
}

/** @param {Error} e @returns {never} */
function nothingChanged(e) {
  throw new Error(`Nothing was changed: ${e.message}`, { cause: e });
}

const GONE = 'This review was deleted with its conversation, so it has no comments and takes none.';
const keyOf = (/** @type {string} */ threadId, /** @type {string} */ itemId) => `${threadId}/${itemId}`;

/** A comment as a page has it. @param {import('./review-index.mjs').CommentLine} line */
const commentOf = ({ a, x, e }) => ({ author: a, text: x, ...(e ? { edited: true } : {}) });

/**
 * A send’s comments that aren’t in yet, by the ids the page gave them with their draft, so a send repeated after a lost
 * answer adds only those. One with no id is always new. @template {{ id?: string }} C @param {ReviewIndex} index @param {C[]} comments @returns {C[]}
 */
export function notYetIn(index, comments) {
  const seen = new Set();
  return comments.filter(({ id }) => id === undefined || (!index.sent.has(id) && !seen.has(id) && seen.add(id)));
}
