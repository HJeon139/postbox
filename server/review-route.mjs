// A page of a review, for the page (#2217, designs/architecture/review-threads.md, “Pages”): the draft’s threads, an
// older revision’s, one thread’s comments, or one thread as it is now. The first page of each is asked for by what it’s
// of, and each next one by the cursor the page before gave.

import { httpError } from './helpers.mjs';
import { publicReview } from './public-state.mjs';
import { cursorOf, NoPage } from './review-cursor.mjs';
import { reviewPage } from './review-paged.mjs';

const count = (/** @type {string | null} */ x) => (x !== null && /^\d{1,15}$/.test(x) ? Number(x) : null);

/**
 * The list a request asks for: by its cursor, or the first page of an older revision’s threads (revision), of a thread’s
 * comments below one (thread, before), or of one thread as it is now (now). @param {string} itemId @param {URLSearchParams} q
 * @returns {import('./review-cursor.mjs').Cursor}
 */
export function listOf(itemId, q) {
  const [revision, thread, before, now] = ['revision', 'thread', 'before', 'now'].map((k) => q.get(k));
  if (q.has('cursor')) return cursorOf(itemId, q.get('cursor'));
  if (revision !== null) {
    const r = count(revision);
    if (r === null || r < 1) throw new NoPage();
    return { kind: 'revision', revision: r };
  }
  if (now) return { kind: 'thread', threadId: now };
  if (thread) {
    const n = before === null ? undefined : count(before);
    if (n === null) throw new NoPage();
    return { kind: 'comments', threadId: thread, ...(n === undefined ? {} : { before: n }) };
  }
  return { kind: 'draft', phase: 'open' };
}

/**
 * One page of a review, with how much of its journal and which history that’s as of. Null for anything that isn’t a
 * review in that conversation, or a page it hasn’t, so every miss is answered alike.
 * @param {{ store: any, apps: { reviews: import('./review-store.mjs').ReviewStore } }} rt @param {string | null} threadId @param {string | null} itemId
 * @param {URLSearchParams} [q]
 */
export async function servedReview({ store, apps: { reviews } }, threadId, itemId, q = new URLSearchParams()) {
  const it = threadId && itemId ? store.item(threadId, itemId) : null;
  if (it?.block?.type !== 'review') return null;
  const got = await Promise.resolve()
    .then(() => reviewPage(reviews, /** @type {string} */ (threadId), /** @type {string} */ (itemId), listOf(/** @type {string} */ (itemId), q)))
    .catch((e) => {
      if (e instanceof NoPage) return null;
      throw httpError(503, e.message);
    });
  return got && publicReview({ ...got, epoch: store.epoch });
}
