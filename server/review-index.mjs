// What a review’s journal says, in memory (designs/architecture/review-threads.md, “The index”): each thread with its
// status, place and where its comments’ words are in the file. It holds no words, and it’s derived: the journal read
// from its start, a line at a time (server/review-journal.mjs), always gives the same one. The shapes of those lines are here.

import { REGION_ANCHOR } from '../shared/review-regions.mjs';
import { KeyOrder } from './review-key-order.mjs';

/** @typedef {'open' | 'addressed' | 'resolved' | 'outdated' | 'deleted'} Status */
/** @typedef {Record<string, any>} Place  a line, with columns and a quote for a selection, or an app’s anchor and region, or a file’s media */
/** @typedef {[excerpt: string, row: number]} OldText  a thread’s text as it finished, with the lines around it, and which of them is its first (excerptOf) */
/** @typedef {[old: number, now: number, count: number]} Run  lines a revision kept, one after another in both texts */
/**
 * What a change leaves of a thread, with only what’s new: its status; its place, and the revision whose text that is on;
 * and its old text, or null once it’s back on its text.
 * @typedef {{ s?: Status, p?: Place, on?: number, x?: OldText | null }} Change
 */
/**
 * A comment: its thread, author, words, whether it’s the person’s correction, and the id the page gave the person’s. A
 * thread’s first also has its place, and the revision that’s on.
 * A thread’s first, by a person Postbox knows by name, says who in w (#2217): which person started it, once `reviews`
 * no longer lists it.
 * @typedef {{ k: 'c', t: string, a: string, x: string, e?: boolean, i?: string, p?: Place, on?: number, w?: string }} CommentLine
 * @typedef {{ k: 's', r: number, ch: [threadId: string, change: Change][] }} ChangeLine  up to 500 threads changed on revision r
 * @typedef {{ k: 'r', r: number, kept: Run[] }} RevisionLine  a revision, and which lines it kept of the one before
 * @typedef {CommentLine | ChangeLine | RevisionLine} Line
 */
/** @typedef {{ at: number, length: number }} Span  where a line is in the journal, in bytes, without its newline */
/**
 * n: how many were started before it. started: the revision it was started on, and at, its place there. on: the revision its place is on. old: its old text, while it isn’t on its
 * own. gone: its text went, so it isn’t on it; a resolved one keeps old either way. key: goes up each time a thread opens, finishes or is deleted, so a list in key order is in that order.
 * person: which person started it, where Postbox knows.
 * @typedef {{ id: string, n: number, by: string, person?: string, started: number, at: Place, status: Status, place: Place, on: number, old: OldText | null, gone: boolean, key: number, comments: Span[] }} Thread
 */

/** A thread with a change made: what of it changes. @param {Thread} thread @param {Change} change */
export const changed = (thread, { s = thread.status, p = thread.place, on = thread.on, x = thread.old }) => ({ status: s, place: p, on, old: x });

export const isOpen = (/** @type {Status} */ status) => status === 'open' || status === 'addressed';

/** Adds to a count kept by key, and drops one that’s 0. @template K @param {Map<K, number>} counts @param {K} key @param {number} by */
function count(counts, key, by) {
  const n = (counts.get(key) ?? 0) + by;
  if (n) counts.set(key, n);
  else counts.delete(key);
}

/**
 * Whether a thread’s text is gone once a change is made: it went, or it finished and opens again without being put back
 * on it. Put back, or finished on its text, it isn’t. @param {Thread} thread @param {Change} change
 */
function goneAfter({ status, gone }, { s = status, x }) {
  if (x === null) return false;
  if (s === 'outdated' || (isOpen(s) && !isOpen(status))) return true;
  return x === undefined && gone;
}

export class ReviewIndex {
  /** @type {Map<string, Thread>} */
  threads = new Map();
  /** The open and addressed threads, in key order. @type {Map<string, Thread>} */
  open = new Map();
  /** The finished and deleted ones, under the revision each was started on, in key order. @type {Map<number, Map<string, Thread>>} */
  finished = new Map();
  /** Every comment, with its thread, in the journal’s order, so a send is found by the bytes it fills. @type {(Span & { thread: Thread })[]} */
  comments = [];
  /** How many threads have each status. @type {Map<Status, number>} */
  counts = new Map();
  /** The comments’ words, in bytes. */
  words = 0;
  /** Each starter’s threads that are addressed. @type {Map<string, number>} */
  addressed = new Map();
  /** Each starter’s that are outdated, by the revision their text went from. @type {Map<string, Map<number, number>>} */
  outdated = new Map();
  /** Each starter’s outdated threads themselves, which a re-review reads without going through the review (#2217). @type {Map<string, Set<Thread>>} */
  outdatedOf = new Map();
  /** How many of those started on each revision are resolved, and how many outdated. @type {Map<number, [resolved: number, outdated: number]>} */
  settled = new Map();
  /** Where each revision’s line is. @type {Map<number, Span>} */
  revisions = new Map();
  /** The journal’s bytes that count, and the lines in them, as the review’s item says. */
  size = 0;
  lines = 0;
  /** How many of those lines were read. */
  read = 0;
  /** The journal doesn’t end in a newline at size, since it was cut short or is missing: the next write starts with one. */
  torn = false;
  /** There’s no file yet, or nothing named in it: the next write makes it. */
  isNew = true;
  #key = 0;
  /** The highest “region N” any thread was ever on: an app review’s next region is past it. */
  regions = 0;
  /** The threads on a region of an app that are still on it: what a new comment’s region is named among (#856, #2217). @type {Set<Thread>} */
  onRegions = new Set();

  /** Each list’s key order, made as it’s first read, and kept up as threads join it. @type {Map<Map<string, Thread>, KeyOrder>} */
  #orders = new Map();

  /** A list in key order, to read a page of it from its newest end (server/review-pages.mjs). @param {Map<string, Thread>} list */
  orderOf(list) {
    let order = this.#orders.get(list);
    if (!order) this.#orders.set(list, (order = new KeyOrder(list)));
    return order;
  }

  /** Puts a thread in a list, at its end, as its key is the newest. @param {Map<string, Thread>} list @param {Thread} thread */
  #put(list, thread) {
    list.set(thread.id, thread);
    this.#orders.get(list)?.put(thread);
  }

  /** The highest key given yet: no page’s cursor is past it (server/review-cursor.mjs). */
  get keys() {
    return this.#key;
  }

  /** How many lines a cut, missing or damaged journal lost. */
  get lost() {
    return this.lines - this.read;
  }

  /** Takes the journal’s next line. One whose thread’s first line is lost, or whose thread, author or words aren’t text, isn’t read. @param {Line} line @param {Span} span */
  add(line, span) {
    if (line.k === 'c') {
      if (![line.t, line.a, line.x].every((v) => typeof v === 'string')) return;
      const thread = this.threads.get(line.t) ?? this.#started(line);
      if (!thread) return;
      const comment = { ...span, thread };
      thread.comments.push(comment);
      this.comments.push(comment);
      this.words += Buffer.byteLength(line.x);
    } else if (line.k === 's') {
      for (const [id, change] of line.ch) {
        const thread = this.threads.get(id);
        if (thread) this.#changed(thread, change);
      }
    } else if (line.k === 'r') this.revisions.set(line.r, span);
    else return;
    this.read++;
  }

  /** Takes lines just written from a byte on. @param {Line[]} lines @param {Buffer[]} rows  each as written @param {number} from */
  append(lines, rows, from) {
    for (const [i, line] of lines.entries()) {
      this.add(line, { at: from, length: rows[i].length - 1 });
      from += rows[i].length;
    }
    this.lines += lines.length;
    this.size = from;
    this.torn = false;
    this.isNew = false;
  }

  /** @param {CommentLine} line @returns {Thread | null} */
  #started({ t, a, p, on, w }) {
    if (!p || !on) return null;
    /** @type {Thread} */
    const thread = {
      id: t,
      n: this.threads.size,
      by: a,
      ...(typeof w === 'string' ? { person: w } : {}),
      started: on,
      at: p,
      status: 'open',
      place: p,
      on,
      old: null,
      gone: false,
      key: ++this.#key,
      comments: [],
    };
    this.threads.set(t, thread);
    this.#put(this.open, thread);
    this.#named(p);
    this.#onRegion(thread);
    this.#count(thread, 1);
    return thread;
  }

  /** Keeps a thread among those on a region while it’s on one. @param {Thread} thread */
  #onRegion(thread) {
    if (thread.place.region && !thread.gone) this.onRegions.add(thread);
    else this.onRegions.delete(thread);
  }

  /** Keeps the highest “region N” a place names. @param {Place | undefined} place */
  #named(place) {
    const n = typeof place?.anchor === 'string' && REGION_ANCHOR.test(place.anchor) ? Number(place.anchor.slice('region '.length)) : 0;
    if (n > this.regions) this.regions = n;
  }

  /** @param {Thread} thread @param {Change} change */
  #changed(thread, change) {
    this.#named(change.p);
    const was = thread.status;
    this.#count(thread, -1);
    thread.gone = goneAfter(thread, change);
    const { status: s } = Object.assign(thread, changed(thread, change));
    this.#onRegion(thread);
    this.#count(thread, 1);
    if (s === was || (isOpen(s) && isOpen(was))) return;
    const left = this.#listOf(thread, was);
    left.delete(thread.id);
    this.#orders.get(left)?.left(thread);
    thread.key = ++this.#key;
    this.#put(this.#listOf(thread, s), thread);
  }

  /** Counts a thread where it is now, or takes it back before it changes. @param {Thread} thread @param {1 | -1} by */
  #count(thread, by) {
    const { status, by: starter, on, started } = thread;
    count(this.counts, status, by);
    if (status === 'addressed') count(this.addressed, starter, by);
    if (status === 'resolved' || status === 'outdated') {
      const settled = this.settled.get(started) ?? [0, 0];
      this.settled.set(started, settled);
      settled[status === 'resolved' ? 0 : 1] += by;
    }
    if (status !== 'outdated') return;
    const of = this.outdatedOf.get(starter) ?? new Set();
    this.outdatedOf.set(starter, of);
    if (by > 0) of.add(thread);
    else of.delete(thread);
    const went = this.outdated.get(starter) ?? new Map();
    this.outdated.set(starter, went);
    count(went, on, by);
  }

  /** @param {Thread} thread @param {Status} status */
  #listOf(thread, status) {
    if (isOpen(status)) return this.open;
    const list = this.finished.get(thread.started) ?? new Map();
    this.finished.set(thread.started, list);
    return list;
  }
}
