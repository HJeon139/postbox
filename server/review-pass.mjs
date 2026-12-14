// Moves the reviews of rooms from before their comments had a journal (#2217, designs/architecture/review-move.md, “The pass
// after start”), one at a time, each in its own turn. A review moves with its first change too, so a pass cut short, or one
// that fails, leaves nothing undone: the next change or start goes on from there.

import { changeReview } from './review-change.mjs';

/** Whether a review’s threads are still in its item. @param {any} it */
const isInline = (it) => it.kind === 'block' && it.block?.type === 'review' && !it.review && it.block.threads?.length > 0;

/** @param {any} rt @param {(line: string) => void} [warn] */
export async function moveReviews(rt, warn = console.warn) {
  const { apps, store } = rt;
  const stopping = () => rt.closing || store.retiring || !store.writable;
  for (const [where, items] of Object.entries(store.state.items))
    for (const { id } of items.filter(isInline)) {
      if (stopping()) return;
      const now = store.pending.item(where, id);
      if (!now || !isInline(now)) continue;
      const move = (/** @type {any} */ it) => ({ threads: it.block.threads, write: (/** @type {any} */ put) => put({}) });
      await changeReview(apps, where, id, { names: [] }, move).catch((e) => {
        if (stopping()) return;
        warn(`Postbox couldn’t move the comments of review ${id} to their own file, so they stay as they were until its next change: ${e.message}`);
      });
      // Or every review there ever was would have its index in memory until the next start, used or not.
      apps.reviews.release(where, id);
    }
}
