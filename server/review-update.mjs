// An author’s update of its review (#2217, designs/architecture/review-updates.md): `threads` says only what changes.
// Every stored thread is placed on the update’s text first, and then each entry is decided on its thread as it is by then
// (review-entries.mjs), in the order sent, and written. A thread no entry names stays as it was, its own author’s too.
// Nothing here writes the item: server/block-update.mjs does, as a revision or in place.

import { boundsErrors, hasLeft, OUTDATED, tallyOf, wordsBytes } from '../shared/review-comments.mjs';
import { splitLines } from '../shared/review-diff.mjs';
import { ownedAuthors } from './review-authors.mjs';
import { decide, started } from './review-entries.mjs';
import { answerThreads } from './review-person.mjs';
import { isElsewhere, newPlaceError, placedIn, placeFor } from './review-place.mjs';
import { reopened } from './review-reopen.mjs';

/** The most comments a thread holds, as the catalog says it (shared/catalog.mjs). */
const COMMENTS = 50;
const THREAD_FULL = `a thread holds up to ${COMMENTS} comments. Send its status alone, start a new comment, or change the text.`;
/** The thread’s text is compared here: its words are in the item. @param {{ text: string }} c @param {{ text: string }} s */
const same = (c, s) => c.text === s.text;

/**
 * A review’s threads as an update goes through them: each by its id, in their order, and how much of the review’s bounds
 * they take, so an entry that resolves one makes room for the next.
 */
class Threads {
  /** @param {any} block  the update, with none of its entries @param {any[]} stored  each on the update’s text */
  constructor(block, stored) {
    this.block = block;
    this.byId = new Map(stored.map((t) => [t.id, t]));
    this.tally = tallyOf(stored);
    /** @type {string[] | null} */
    this.split = null;
  }
  /** The update’s text, split once however many comments it starts. */
  lines() {
    this.split ??= splitLines(this.block.content);
    return this.split;
  }
  list() {
    return [...this.byId.values()];
  }
  /**
   * Why a thread can’t hold these words and this status, or null. Only what the entry adds counts: one that adds nothing
   * fits a review already past its bounds. @param {any} t  undefined for a new one @param {string[]} words @param {string} next
   */
  full(t, words, next) {
    if (words.length && (t?.comments.length ?? 0) + words.length > COMMENTS) return THREAD_FULL;
    const { threads, open, bytes } = this.tally;
    const opens = next === 'open' && t?.status !== 'open';
    const [why] = boundsErrors({ threads: t ? 0 : threads + 1, open: opens ? open + 1 : 0, bytes: words.length ? bytes + wordsBytes(words) : 0 });
    return why ? why[0].toLowerCase() + why.slice(1) : null;
  }
  /** @param {any} t  the thread as an entry leaves it @param {string[]} words  what it added */
  keep(t, words) {
    const was = this.byId.get(t.id);
    this.tally.threads += was ? 0 : 1;
    this.tally.open += Number(t.status === 'open') - Number(was?.status === 'open');
    this.tally.bytes += wordsBytes(words);
    this.byId.set(t.id, t);
  }
}

/**
 * The review an update makes, with what its author is told of the entries.
 * @param {any} found  the block item as it was @param {any} block  the update, checked, without its entries
 * @param {import('../shared/review-entries.mjs').Entry[]} entries
 * @param {Map<string, { status: string, by: string }>} unread  the changes of status the author hasn’t read (unreadOn)
 * @returns {{ existing: any, block: any, reviews: Record<string, any>, told: import('./review-entries.mjs').Told[] }}
 *   existing: the item as the update reads it, an answer from before #1143 as threads; reviews: what to write beside it
 *   when that changed
 */
export function reviewUpdate(found, block, entries, unread) {
  // A review stored before the author rule reads as its agent’s, as review_block and the person’s answer read it (#1208).
  const existing = answerThreads(ownedAuthors(found));
  const stored = existing.block.threads ?? [];
  const before = new Map(stored.map((/** @type {any} */ t) => [t.id, t]));
  const threads = new Threads(block, stored.map(placedIn(existing, block)));
  const own = `@${existing.handle}`;
  const told = entries.flatMap((entry) => {
    const t = threads.byId.get(entry.id);
    const said = t ? changed(threads, entry, t, { own, was: before.get(entry.id), unread: unread.get(entry.id) }) : added(threads, entry, own);
    return said.map((x) => /** @type {import('./review-entries.mjs').Told} */ ({ ...x, id: entry.name }));
  });
  const list = threads.list();
  return {
    existing,
    block: list.length || existing.block.threads ? { ...block, threads: list } : block,
    reviews: existing === found ? {} : { reviews: existing.reviews },
    told,
  };
}

/**
 * Applies an entry to the thread it names. @param {Threads} threads @param {import('../shared/review-entries.mjs').Entry} entry
 * @param {any} t  the thread by now @param {{ own: string, was: any, unread?: { status: string, by: string } }} by  was: it as
 *   stored, before this update’s text, if it was @returns {Record<string, any>[]}  what its author is told
 */
function changed(threads, entry, t, { own, was, unread }) {
  const { block } = threads;
  const view = {
    starter: t.comments[0].author,
    status: t.status,
    gone: hasLeft(t) || t.status === OUTDATED,
    elsewhere: [t, was ?? t].every((at) => isElsewhere(block, entry.place, at)),
    said: t.comments,
  };
  const did = decide(entry, view, { own, same, unread, fits: (words, next) => threads.full(t, words, next) });
  if ('left' in did) return [{ why: 'left', said: typeof did.left === 'string' ? did.left : takenText(block, t) }];
  const { words, status, opens } = did;
  if (words.length || status !== t.status) {
    const said = words.length ? { ...t, comments: [...t.comments, ...words.map((text) => ({ author: own, text }))] } : t;
    threads.keep(opens ? reopened(said, block.content) : { ...said, status }, words);
  }
  return did.told;
}

/** Starts the comment an entry adds. @param {Threads} threads @param {import('../shared/review-entries.mjs').Entry} entry @param {string} own */
function added(threads, entry, own) {
  const { block } = threads;
  const did = started(entry, {
    own,
    fits: (words, next) => threads.full(undefined, words, next),
    placeError: (place) => newPlaceError(block, placeFor(block, place), threads.list(), () => threads.lines()),
  });
  if ('left' in did) return [{ why: 'left', said: did.left }];
  const comments = did.words.map((text) => ({ author: own, text }));
  threads.keep({ id: entry.id, status: 'open', ...placeFor(block, did.place), comments }, did.words);
  return did.told;
}

/** @param {any} block @param {any} t  the thread that has the id */
const takenText = (block, t) =>
  `that id is a comment on ${t.line === undefined ? `“${t.anchor ?? 'the draft'}”` : `line ${t.line}`}. Use a new id for a new comment, or leave ${block.format === 'app' ? 'anchor' : 'line'} out to reply there.`;
