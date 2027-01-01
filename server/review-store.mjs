// The store of a review’s threads and comments (#2217): one append-only journal a review, and an index in memory made
// from it on the first use after a load. Every change of a review takes its turn in one queue, and one event names its
// lines by raising the size its item keeps, so a change is whole or absent. The event is emitted, not committed, so the
// next change is always decided on this one; the person’s answer’s, and one decided on it, is heard only once the
// event log is synced through it (designs/architecture/review-threads.md, “A write”).

import { linesOf } from './review-convert.mjs';
import { reviewFolder } from './review-folders.mjs';
import { ReviewIndex } from './review-index.mjs';
import { journalRows, readJournal, readSpans, writeJournal } from './review-journal.mjs';
import { memoryFiles } from './review-memory.mjs';
import { commentOf, partOf, touchedBy } from './review-part.mjs';
import { inlineReview } from './review-person.mjs';
import { heardOnceSynced, heldForSync } from './store-synced.mjs';

/**
 * @typedef {import('./review-index.mjs').Line} Line
 * @typedef {import('./review-index.mjs').Run} Run
 * @typedef {import('./review-index.mjs').Span} Span
 * @typedef {import('./review-pages.mjs').Found} Found
 */
/**
 * What a change decides from: the index, the item with what’s held, the words of comments, and what each revision after
 * one kept, in order up to another (the review’s own, if none is given), or null when the journal lost one.
 * @typedef {{ index: ReviewIndex, item: any, words: (spans: Span[]) => Promise<any[]>, keptSince: (after: number, to?: number) => Promise<Run[][] | null> }} Review
 */
/**
 * What a change writes. Its patch is of the item’s other keys, and sent() runs once it’s in, in the same tick. Instead of
 * both, write() makes the event itself, given what to put in it (Named), and answers whether it made one, or AGAIN. revision: the
 * review’s number once this is in, when the change makes it a new one. synced: heard only once the log holds it.
 * @typedef {{ lines: Line[], revision?: number, patch?: Record<string, any>, sent?: () => void, write?: (named: Named) => boolean | typeof AGAIN, synced?: boolean }} Decision
 * @typedef {{ review?: any, journal?: { from: number | null, size: number, threads: any[] } }} Named  review: the item’s new key, or
 *   none for a change of no comment; journal: what goes beside the patch, for a page that has the review whole
 */
/**
 * A review’s journal as one change or read uses it. moving: the lines an inline review’s threads make, which aren’t
 * written yet. @typedef {Review & { path: string, moving: Buffer, forget: () => void }} Book
 */

const NONE = Buffer.alloc(0);
/** Its item was written while the change was, or what else it was decided on changed: it’s decided again. */
export const AGAIN = Symbol('again');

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
    /** The journals of a store with no data folder. */
    this.memory = store.dir ? null : memoryFiles();
  }

  get io() {
    return this.memory?.io ?? this.store.io;
  }

  /**
   * Makes one change of a review, after those before it. decide gives what to write, from the review as they left it, or
   * null for nothing. @param {string} threadId @param {string} itemId
   * @param {(review: Review) => Decision | null | Promise<Decision | null>} decide
   * @returns {Promise<[from: number, to: number] | null>}  the bytes its lines fill; rejects, with nothing changed, when it’s refused
   */
  change(threadId, itemId, decide) {
    const heard = { done: Promise.resolve() };
    const changed = this.#queued(threadId, itemId, async () => {
      for (;;) {
        const done = await this.#change(threadId, itemId, decide, heard);
        if (done !== AGAIN) return done;
      }
    });
    // A synced change is answered once its events are heard; the next is decided on them meanwhile, as store.pending has them.
    return changed.then(async (bytes) => {
      await heard.done;
      return bytes;
    });
  }

  /** @template T @param {string} threadId @param {string} itemId @param {() => Promise<T>} turn @returns {Promise<T>} */
  #queued(threadId, itemId, turn) {
    this.#changes++;
    const key = keyOf(threadId, itemId);
    const done = (this.#queues.get(key) ?? Promise.resolve()).then(turn);
    const ended = done.then(
      () => {},
      () => {}, // its caller hears it
    );
    this.#queues.set(key, ended);
    void ended.then(() => this.#queues.get(key) === ended && this.#queues.delete(key));
    return done;
  }

  /** Waits for every change under way, and any sent meanwhile: before the store closes, so none writes to a folder another Postbox has. */
  async settled() {
    for (let seen = -1; seen !== this.#changes; ) {
      seen = this.#changes;
      await Promise.all(this.#queues.values());
    }
  }

  /** Forgets a review’s index, which its next use makes again. @param {string} threadId @param {string} itemId */
  release(threadId, itemId) {
    this.#indexes.delete(keyOf(threadId, itemId));
  }

  /**
   * Reads a review, after the changes before it: one under way has lines in the index that aren’t named yet. A Retry
   * meanwhile may have put other words where they were, so it’s read again.
   * @template T @param {string} threadId @param {string} itemId @param {(book: Book) => Promise<T>} use @returns {Promise<T>}
   */
  read(threadId, itemId, use) {
    return this.#queued(threadId, itemId, async () => {
      for (;;) {
        const { epoch } = this.store;
        try {
          const got = await use(await this.#book(threadId, itemId));
          if (this.store.epoch === epoch) return got;
        } catch (e) {
          if (this.store.epoch === epoch) throw e;
        }
      }
    });
  }

  /**
   * A page of a review, with its words. find picks it from the index (server/review-pages.mjs).
   * @param {string} threadId @param {string} itemId @param {(index: ReviewIndex) => Found} find @returns {Promise<Found>}
   */
  page(threadId, itemId, find) {
    return this.read(threadId, itemId, async ({ index, words }) => {
      const { entries, next } = find(index);
      const said = await words(entries.flatMap((e) => e.comments ?? [e]));
      const filled = entries.map(({ at: _at, length: _length, ...e }) =>
        e.comments ? { ...e, comments: said.splice(0, e.comments.length) } : { ...said.shift(), ...e },
      );
      return { entries: filled, next };
    });
  }

  /**
   * Every comment of a review by its thread, and what each revision kept, in one pass over the journal: read one by one,
   * a long review’s take many times as long. @param {Book} book
   */
  async all({ index, path, moving }) {
    /** @type {Map<string, any[]>} */
    const comments = new Map();
    /** @type {Map<number, Run[]>} */
    const kept = new Map();
    const take = (/** @type {any} */ line) => {
      if (line.k === 'r') kept.set(line.r, line.kept);
      if (line.k !== 'c' || !index.threads.has(line.t)) return;
      const of = comments.get(line.t) ?? [];
      comments.set(line.t, of);
      of.push(commentOf(line));
    };
    if (moving.length) for (const row of moving.toString().trimEnd().split('\n')) take(JSON.parse(row));
    else await readJournal(this.io, path, index.size, take);
    return { comments, kept };
  }

  /**
   * @param {string} threadId @param {string} itemId @param {(review: Review) => Decision | null | Promise<Decision | null>} decide
   * @param {{ done: Promise<void> }} heard  set to when a synced change’s events are heard @returns {Promise<[number, number] | null | typeof AGAIN>}
   */
  async #change(threadId, itemId, decide, heard) {
    const { store } = this;
    const { epoch } = store;
    this.#mustTake(epoch, threadId, itemId);
    const before = { ...store.pending.item(threadId, itemId) };
    const book = await this.#book(threadId, itemId).catch(nothingChanged);
    const decision = await decide({ ...book, words: (of) => book.words(of).catch(nothingChanged) });
    if (!decision) return null;
    const { lines } = decision;
    this.#mustTake(epoch, threadId, itemId); // the store may have closed meanwhile, and then nothing is written
    const { index } = book;
    const names = lines.length > 0 || book.moving.length > 0;
    const from = names ? await this.#write(book, lines) : index.size;
    const part = names ? await partOf(index, decision.revision ?? before.revision ?? 1, book.words).catch((e) => undone(book, e)) : undefined;
    // One tick from here: nothing comes between the check, the event and who hears it.
    try {
      this.#mustTake(epoch, threadId, itemId);
      const journal = { from: before.review?.size ?? null, size: index.size, threads: touchedBy(index, lines) };
      const same = sameItem(before, store.pending.item(threadId, itemId));
      const event = () => (same ? this.#event(threadId, itemId, decision, part ? { review: part, journal } : {}) : AGAIN);
      // Decided on an answer not yet heard, it names that answer’s bytes and words: heard with it, or dropped with it.
      const synced = decision.synced || heldForSync(store, (ev) => ev.data?.threadId === threadId && ev.data?.id === itemId);
      const [wrote, done] = synced ? heardOnceSynced(store, event) : [event(), heard.done];
      heard.done = done;
      if (names && wrote === true) this.#indexes.set(keyOf(threadId, itemId), Promise.resolve(index));
      else if (names) book.forget();
      if (wrote === AGAIN) return AGAIN;
      return wrote ? [from, index.size] : null;
    } catch (e) {
      if (names) book.forget();
      throw e;
    }
  }

  /** Makes a change’s event, and says whether there is one. @param {string} threadId @param {string} itemId @param {Decision} decision @param {Named} named */
  #event(threadId, itemId, { patch, sent, write }, { review, journal }) {
    if (write) return write({ review, journal });
    this.store.emit('item.patch', { threadId, id: itemId, patch: { ...patch, ...(review ? { review } : {}) }, ...(journal ? { journal } : {}) });
    sent?.();
    return true;
  }

  /**
   * Writes a change’s lines where the journal ends, after the rows of a review that moves, and puts them in the index:
   * the byte they start at. The index goes when they fail, or when no event names them. @param {Book} book @param {Line[]} lines
   */
  async #write(book, lines) {
    const { index, path, moving } = book;
    const gap = Buffer.from(index.torn ? '\n' : '');
    const from = index.size + gap.length;
    const rows = journalRows(lines, from);
    const at = moving.length ? 0 : index.size;
    await writeJournal(this.io, path, Buffer.concat([moving, gap, ...rows]), at, index.isNew && !this.memory).catch((e) => undone(book, e));
    index.append(lines, rows, from);
    return from;
  }

  /** Refuses a change the store can’t take: it’s closed, it was loaded again since the change was decided, or the review is gone. @param {string} epoch @param {string} threadId @param {string} itemId */
  #mustTake(epoch, threadId, itemId) {
    const { store } = this;
    if (!store.writable || store.retiring) throw new Error(`Nothing was changed: ${store.cause?.message}`, { cause: store.cause });
    if (store.epoch !== epoch) throw new Error('Nothing was changed: Postbox read its data again meanwhile. Try again.');
    if (!store.pending.item(threadId, itemId)) throw new Error(GONE);
  }

  /** A review’s journal, with its index, made on its first use since the last load. @param {string} threadId @param {string} itemId @returns {Promise<Book>} */
  async #book(threadId, itemId) {
    const item = this.store.pending.item(threadId, itemId);
    if (!item) throw new Error(GONE);
    if (this.#epoch !== this.store.epoch) this.#indexes.clear();
    this.#epoch = this.store.epoch;
    const key = keyOf(threadId, itemId);
    const path = this.#path(threadId, itemId);
    const forget = () => void this.#indexes.delete(key);
    const inline = item.review ? null : inlineReview(item);
    const { index, moving } = inline ? await inlineIndex(inline) : { index: await this.#index(key, path, item.review), moving: NONE };
    const spans = (/** @type {Span[]} */ of) =>
      moving.length && index.isNew
        ? Promise.resolve(of.map(({ at, length }) => JSON.parse(moving.subarray(at, at + length).toString())))
        : readSpans(this.io, path, of).catch((e) => {
            forget(); // damaged since: read again at the next use, which counts what’s lost
            throw e;
          });
    return {
      index,
      item: inline ?? item,
      path,
      moving,
      forget,
      words: async (of) => (await spans(of)).map(commentOf),
      keptSince: (after, to = item.revision ?? 1) => keptSince(index, spans, after, to),
    };
  }

  /** @param {string} key @param {string} path @param {{ size: number, lines: number }} review  what the item names of the journal @returns {Promise<ReviewIndex>} */
  #index(key, path, review) {
    const made = this.#indexes.get(key) ?? this.#load(path, review);
    this.#indexes.set(key, made);
    // One that can’t be read is tried again at the next use.
    made.catch(() => this.#indexes.get(key) === made && this.#indexes.delete(key));
    // Its size is what the item names, or it’s another’s: whatever the cause, it’s read again.
    return made.then((index) => {
      if (index.size === review.size) return index;
      const again = this.#load(path, review);
      this.#indexes.set(key, again);
      return again;
    });
  }

  /** @param {string} path @param {{ size: number, lines: number }} review */
  async #load(path, { size, lines }) {
    const index = new ReviewIndex();
    const { torn, missing } = await readJournal(this.io, path, size, (line, span) => index.add(line, span));
    return Object.assign(index, { size, lines, torn, isNew: missing });
  }

  /** @param {string} threadId @param {string} itemId @returns {string} */
  #path(threadId, itemId) {
    if (this.memory) return keyOf(threadId, itemId);
    const path = reviewFolder(this.store, threadId, `${itemId}.jsonl`);
    if (!path) throw new Error('A review’s comments need a data folder.');
    return path;
  }
}

/**
 * An inline review’s index and the rows its threads make, from the journal’s start: none while it has no thread.
 * @param {any} item @returns {Promise<{ index: ReviewIndex, moving: Buffer }>}
 */
async function inlineIndex(item) {
  const index = new ReviewIndex();
  const lines = item.block?.threads?.length ? await linesOf(item) : [];
  const rows = journalRows(lines, 0);
  index.append(lines, rows, 0);
  return { index: Object.assign(index, { isNew: true }), moving: Buffer.concat(rows) };
}

/** What each revision after one kept, up to another. @param {ReviewIndex} index @param {(of: Span[]) => Promise<any[]>} spans @param {number} after @param {number} to @returns {Promise<Run[][] | null>} */
async function keptSince(index, spans, after, to) {
  const of = [];
  for (let r = after + 1; r <= to; r++) of.push(index.revisions.get(r));
  const lines = await spans(of.filter((span) => span !== undefined)).catch(nothingChanged);
  return allKept(
    of.map((span) => span && lines.shift().kept),
    index.lost,
  );
}

/**
 * What revisions kept, in order, given what their lines say. One with no line changed no text, as an app’s new code doesn’t
 * (app-review.mjs), so it kept all of it; but in a journal that lost lines, nobody can say which, so it’s null.
 * @param {(Run[] | undefined)[]} said @param {number} lost @returns {Run[][] | null}
 */
export function allKept(said, lost) {
  if (lost && said.includes(undefined)) return null;
  return said.map((runs) => runs ?? [[1, 1, Number.MAX_SAFE_INTEGER]]);
}

/** Whether an item is as it was: each key’s value is another once it’s written. @param {any} before @param {any} now */
function sameItem(before, now) {
  const keys = Object.keys(now);
  return keys.length === Object.keys(before).length && keys.every((k) => Object.is(before[k], now[k]));
}

/** @param {Error} e @returns {never} */
function nothingChanged(e) {
  throw new Error(`Nothing was changed: ${e.message}`, { cause: e });
}

/** A change that failed once its lines were on their way: the index goes, since it may have what no event names. @param {Book} book @param {Error} e @returns {never} */
function undone(book, e) {
  book.forget();
  return nothingChanged(e);
}

const GONE = 'This review was deleted with its conversation, so it has no comments and takes none.';
const keyOf = (/** @type {string} */ threadId, /** @type {string} */ itemId) => `${threadId}/${itemId}`;
