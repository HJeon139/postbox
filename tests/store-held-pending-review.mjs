// The store.pending reads of server/review-*.mjs, by file and function, with the reason each read decides a write: moved out
// of tests/store-held-pending-sites.mjs, at its length limit, and spread back into its PENDING.

/** store.pending reads in a review’s own modules. */
export const REVIEW_PENDING = {
  'review-comments.mjs': ['find'], // review_block writes the block’s threads, so it reads them as written: an author’s held reply stays (#2214)
  'review-copies.mjs': ['place', 'place', 'tidy'], // the review’s files and its conversation as written: a copy a held write names isn’t removed (#2219)
  'review-correct.mjs': ['correctComment'], // the review’s threads as written, so a second correction behind a held commit keeps the first (#2067)
  // whether a waiting re-review has anything left for its agent, and the review whose stopped wake is recorded on it, each
  // maybe written behind a held commit
  'review-rereview.mjs': ['dropSpent', 'dropSpent', 'reviewStopped'],
  'review-status.mjs': ['setThreadStatus'], // the review’s threads as written, so a resolve behind a held commit keeps what it holds (#2067, #2215)
  'review-store.mjs': ['page', 'page', 'page'], // a review’s change and its index, from the item as written: in #change, #mustTake and #index, filed under page (#2217)
};
