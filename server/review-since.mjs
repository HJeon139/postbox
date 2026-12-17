// What has changed on a block since a review of it was written (#2417). One that waited for its author is often of text
// since replaced, and over comments since settled, and its author took a whole turn to find that out.

import { ADDRESSED } from '../shared/review-comments.mjs';
import { isOpen } from './review-index.mjs';

/**
 * The revision a block is at now, for a review written of an earlier one, and which of its comments are over, by their
 * threads. Read from the block’s item, which holds the review’s first threads and how many are open: when every open one is
 * there, a comment whose thread isn’t has been settled. Nothing is read from disk, or a Stop meanwhile would lose a
 * review its agent was never given.
 * @param {any} it  the block’s item, or null @param {any} event
 */
export function sinceReview(it, event) {
  const now = it?.revision ?? 1;
  return { ...(event.revision && now > event.revision ? { now } : {}), since: it?.review ? commentsOver(it.review, event.values?.comments ?? []) : {} };
}

/** @param {any} review  what the item says of its threads @param {any[]} comments @returns {Record<string, string>} */
function commentsOver({ first = [], counts = {} }, comments) {
  const open = new Map(first.filter((/** @type {any} */ t) => isOpen(t.status)).map((/** @type {any} */ t) => [t.id, t.status]));
  const every = open.size >= (counts.open ?? 0) + (counts.addressed ?? 0);
  /** @type {Record<string, string>} */
  const since = {};
  for (const { threadId } of comments) {
    if (open.get(threadId) === ADDRESSED) since[threadId] = 'you’ve addressed this since';
    else if (threadId && every && !open.has(threadId)) since[threadId] = 'settled since';
  }
  return since;
}
