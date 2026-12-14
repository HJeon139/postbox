// A review whole, for the page (#2217, designs/architecture/review-move.md, “The page”): every thread with every comment,
// once the person looks at something that isn’t in its item’s first page.

import { httpError } from './helpers.mjs';
import { publicReview } from './public-state.mjs';
import { wireThread } from './review-part.mjs';
import { allThreads } from './review-whole.mjs';

/**
 * A review’s threads, in the order they were started, each where it is on the text now, with how much of its journal and
 * which history that’s as of. Null for anything that isn’t a review in that conversation, so every miss is answered alike.
 * @param {{ store: any, apps: { reviews: import('./review-store.mjs').ReviewStore } }} rt @param {string | null} threadId @param {string | null} itemId
 */
export async function servedReview({ store, apps: { reviews } }, threadId, itemId) {
  const it = threadId && itemId ? store.item(threadId, itemId) : null;
  if (it?.block?.type !== 'review') return null;
  const got = await reviews
    .read(/** @type {string} */ (threadId), /** @type {string} */ (itemId), async (book) => {
      const threads = await allThreads(reviews, book);
      return {
        size: book.index.size,
        lost: book.index.lost,
        revision: book.item.revision ?? 1,
        threads: threads.map(({ thread, now }) => ({ ...wireThread(thread), ...now })),
      };
    })
    .catch((e) => {
      throw httpError(503, e.message);
    });
  return publicReview({ ...got, epoch: store.epoch });
}
