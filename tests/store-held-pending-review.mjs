// The store.pending reads of server/review-*.mjs, by file and function, with the reason each read decides a write: moved out
// of tests/store-held-pending-sites.mjs, at its length limit, and spread back into its PENDING.

/** store.pending reads in a review’s own modules. */
export const REVIEW_PENDING = {
  // The open reviews of an app whose code changed, as written: each, its author and what its update leaves (#2221).
  'app-review.mjs': ['reviewsOf', 'reviewsOf', 'reviseReviews', 'reviseReviews', 'reviseReviews', 'reviseReviews'],
  'review-comments.mjs': ['record', 'find'], // review_block writes the block’s threads, so it reads them as written: an author’s held reply stays (#2214); and the review it leaves, for its answer (#2221)
  'review-copies.mjs': ['place', 'place', 'tidy'], // the review’s files and its conversation as written: a copy a held write names isn’t removed (#2219)
  'review-correct.mjs': ['correctComment'], // the review’s threads as written, so a second correction behind a held commit keeps the first (#2067)
  // whether a waiting re-review has anything left for its agent, and the review whose stopped wake is recorded on it, each
  // maybe written behind a held commit; and the review an author is to hear of, as it is now
  'review-rereview.mjs': ['dropSpent', 'dropSpent', 'dropSpent', 'reviewStopped'],
  // Who a review waits on (#2221), all as written: who is asked decides a write, and an ask, a verdict or a list may be held
  // behind a commit. The review an update leaves; each review an agent leaves, before and after; the sessions asked.
  'review-kept.mjs': ['keptReview'],
  'review-required.mjs': ['leaveReviews', 'leaveReview'],
  'review-stands.mjs': ['stuckSays', 'conversationOf'],
  'review-turns.mjs': ['authorOf', 'ask', 'inHand', 'askedStill', 'askedStill', 'stillOpen', 'checkAsks', 'checkAsks'], // and the state of each open ask’s entry
  'review-status.mjs': ['setThreadStatus'], // the review’s threads as written, so a resolve behind a held commit keeps what it holds (#2067, #2215)
  'review-store.mjs': ['page', 'page', 'page'], // a review’s change and its index, from the item as written: in #change, #mustTake and #index, filed under page (#2217)
};
