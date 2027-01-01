// What Delivery settles before any turn starts from an agent’s inbox (delivery.mjs, wake): spent re-reviews and the
// notices no longer true (review-rereview.mjs), and follow-ups for a review’s pictures of a revision it moved past
// (review-picture-record.mjs, #2581), so none starts a turn.

import { supersededDropped } from './review-picture-record.mjs';
import { dropSpent as rereviewsDropped } from './review-rereview.mjs';

/** @param {any} delivery @param {string} sessionId */
export function dropSpent(delivery, sessionId) {
  rereviewsDropped(delivery, sessionId);
  supersededDropped(delivery, sessionId);
}
