// What a reviewer’s own comments on a review wait on it for (#2217): how many its author addressed, and the newest
// revision whose text one of them went from, read by whose turn it is (shared/review-states.mjs) and by re-review
// (server/review-rereview.mjs).

import { ADDRESSED, OUTDATED, startedBy } from './review-comments.mjs';

/**
 * What an agent’s own threads on a review wait on it for: how many are addressed, and the newest revision whose text one
 * of them went from, or 0. A review whose threads are in its journal says it for them (server/review-part.mjs).
 * @param {any} item @param {string} handle @returns {{ addressed: number, outdated: number }}
 */
export function waitsOf(item, handle) {
  const by = `@${handle}`;
  if (item.review) return Object.hasOwn(item.review.waits, by) ? item.review.waits[by] : { addressed: 0, outdated: 0 };
  const own = (item.block.threads ?? []).filter((/** @type {any} */ t) => startedBy(t, handle));
  return {
    addressed: own.filter((/** @type {any} */ t) => t.status === ADDRESSED).length,
    outdated: Math.max(0, ...own.filter((/** @type {any} */ t) => t.status === OUTDATED).map((/** @type {any} */ t) => t.outdated.revision)),
  };
}
