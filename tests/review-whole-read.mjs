// A review with all its comments, read through the store in one pass over its journal, after the changes before it: what
// the move’s tests hold a moved review to. Postbox itself reads a review a page at a time (server/review-paged.mjs, #2217).

import { allKept } from '../server/review-kept-runs.mjs';
import { yieldTurn } from '../server/review-moves.mjs';
import { threadNow } from '../server/review-working.mjs';

/** The most threads placed before others get a turn: each finished one looks for its text in the review’s. */
const PIECE = 100;

/**
 * A review’s item as an inline one is, with its threads in its block: each as it is on the text now. Its item as it was
 * while it’s inline. @param {import('../server/review-store.mjs').ReviewStore} reviews @param {string} threadId @param {string} itemId
 */
export const wholeReview = (reviews, threadId, itemId) =>
  reviews.read(threadId, itemId, async (book) => {
    const threads = await allThreads(reviews, book);
    const { item, index } = book;
    // Damaged since its last change, its item doesn’t say so yet.
    const review = item.review && { ...item.review, lost: index.lost };
    return { ...item, ...(review ? { review } : {}), block: { ...item.block, threads: threads.map(({ now }) => now) } };
  });

/**
 * Every thread of a review, deleted ones aside, in the order they were started. @param {import('../server/review-store.mjs').ReviewStore} reviews
 * @param {import('../server/review-store.mjs').Book} book @returns {Promise<{ thread: import('../server/review-index.mjs').Thread, now: any }[]>}
 */
export async function allThreads(reviews, book) {
  const { index, item } = book;
  const revision = item.revision ?? 1;
  const { comments, kept } = await reviews.all(book);
  const now = { revision, content: item.block.content, keptSince: async (/** @type {number} */ after) => since(kept, after, revision, index.lost) };
  const out = [];
  for (const [i, thread] of [...index.threads.values()].entries()) {
    if (i % PIECE === PIECE - 1) await yieldTurn();
    if (thread.status !== 'deleted') out.push({ thread, now: await threadNow(thread, comments.get(thread.id) ?? [], now) });
  }
  return out;
}

/** What each revision after one kept, up to another. @param {Map<number, import('../server/review-index.mjs').Run[]>} kept @param {number} after @param {number} to @param {number} lost */
function since(kept, after, to, lost) {
  const said = [];
  for (let r = after + 1; r <= to; r++) said.push(kept.get(r));
  return allKept(said, lost);
}
