// A page of a review, by its cursor (#2217, designs/architecture/review-threads.md, “Pages”): for the page’s route and an
// agent’s read_message alike. What one reads is a page’s threads and their comments’ words, never the whole review, so a
// page costs the same however long the review ran. Each thread goes out as an event’s does, with the comments it brings
// by their numbers (shared/review-wire.mjs puts them in their places).

import { cursorOf, cursorText, NoPage } from './review-cursor.mjs';
import { keysBelow, PAGE } from './review-pages.mjs';
import { wireThread } from './review-part.mjs';
import { threadNow } from './review-working.mjs';

/**
 * @typedef {import('./review-index.mjs').Thread} Thread
 * @typedef {import('./review-cursor.mjs').Cursor} Cursor
 * @typedef {{ revision: number, size: number, lost: number, list: Cursor, threads: any[], next: string | null }} Page
 */

const NONE = new Map();
/**
 * What a page gives of the threads in its list: all but deleted ones, the only threads its filter passes over. Nothing
 * deletes a thread until sheet 8 of designs/review-cases.md, which gives deleted threads a list of their own, so no page
 * passes a run of them (#2217). @param {Thread} t
 */
const shown = (t) => t.status !== 'deleted';
/** Of a thread’s comments, the numbers of its first and its newest two. @param {Thread} t */
const shortOf = ({ comments }) => [...comments.keys()].filter((i) => i === 0 || i >= comments.length - 2);
/** The numbers from one up to another. @param {number} from @param {number} to */
const range = (from, to) => Array.from({ length: Math.max(0, to - from) }, (_v, i) => from + i);

/**
 * One page of a review. Rejects with NoPage, having read nothing, for a cursor Postbox didn’t make for this review, or
 * that names what it doesn’t have. @param {import('./review-store.mjs').ReviewStore} reviews @param {string} threadId
 * @param {string} itemId @param {unknown} which  the cursor, or nothing for the draft’s first page; or the list itself
 * @returns {Promise<Page>}
 */
export function reviewPage(reviews, threadId, itemId, which) {
  const list = which !== null && typeof which === 'object' ? /** @type {Cursor} */ (which) : cursorOf(itemId, which);
  return reviews.read(threadId, itemId, (book) => pageIn(book, itemId, list));
}

/** @param {import('./review-store.mjs').Book} book @param {string} itemId @param {Cursor} list @returns {Promise<Page>} */
async function pageIn(book, itemId, list) {
  const { index, item } = book;
  const revision = item.revision ?? 1;
  const found = picked(index, revision, list);
  const said = await book.words(found.threads.flatMap(([t, numbers]) => numbers.map((i) => t.comments[i])));
  const now = { revision, content: item.block?.content, keptSince: book.keptSince };
  const threads = [];
  for (const [t, numbers] of found.threads) {
    const brought = numbers.map((i) => [i, said.shift()]);
    threads.push(list.kind === 'thread' ? { ...(await placedNow(t, now)), said: brought } : { ...wireThread(t), said: brought });
  }
  const next = found.next && cursorText(itemId, found.next);
  return { revision, size: index.size, lost: index.lost, list, threads, next };
}

/**
 * Which threads a page has, with the numbers of the comments it brings of each, and the list’s next page.
 * @param {import('./review-index.mjs').ReviewIndex} index @param {number} revision @param {Cursor} list
 * @returns {{ threads: [Thread, number[]][], next: Cursor | null }}
 */
function picked(index, revision, list) {
  if (list.kind === 'draft' || list.kind === 'revision') {
    if ((list.before ?? 0) > index.keys + 1) throw new NoPage();
    if (list.kind === 'revision' && list.revision >= revision) throw new NoPage();
    const { threads, next } = keysBelow(index, listIn(index, revision, list), PAGE.finished, list.before, shown);
    const then = next === null ? null : { ...list, before: next };
    // The draft’s open threads, then those finished on the revision now.
    const [resolved, outdated] = index.settled.get(revision) ?? [0, 0];
    const after = list.kind === 'draft' && list.phase === 'open' && resolved + outdated > 0 ? { kind: 'draft', phase: 'finished' } : null;
    return { threads: threads.map((t) => [t, shortOf(t)]), next: /** @type {Cursor | null} */ (then ?? after) };
  }
  const t = index.threads.get(list.threadId);
  if (t && !shown(t)) throw new NoPage(`Thread ${t.id} was deleted since, so it has no more pages. read_message { id } reads the review as it is now.`);
  if (!t) throw new NoPage();
  if (list.kind === 'thread') return { threads: [[t, shortOf(t)]], next: null };
  const end = list.before ?? t.comments.length;
  if (end > t.comments.length) throw new NoPage();
  const start = Math.max(0, end - PAGE.comments);
  return { threads: [[t, range(start, end)]], next: start ? { ...list, before: start } : null };
}

/**
 * The threads a list of threads is of, in key order. @param {import('./review-index.mjs').ReviewIndex} index @param {number} revision
 * @param {Cursor & { kind: 'draft' | 'revision' }} list @returns {Map<string, Thread>}
 */
function listIn(index, revision, list) {
  if (list.kind === 'revision') return index.finished.get(list.revision) ?? NONE;
  return list.phase === 'open' ? index.open : (index.finished.get(revision) ?? NONE);
}

/**
 * A thread as the draft would have it now: a finished one where its text is on the text now, or with its old text, as a
 * reply would open it. @param {Thread} t @param {any} now
 */
async function placedNow(t, now) {
  const { id: _id, status: _status, comments: _comments, ...here } = await threadNow(t, [], now);
  const { id, n, status, started, at, count } = wireThread(t);
  return { id, n, status, ...here, started, at, count };
}
