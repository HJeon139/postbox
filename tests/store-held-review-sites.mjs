// The store.pending reads of a review’s modules, placed for tests/store-held-guard.test.mjs as store-held-pending-sites.mjs
// places the rest.

export const REVIEW_PENDING = {
  'review-comments.mjs': ['find'], // review_block writes the block’s threads, so it reads them as written: an author’s held reply stays (#2214)
  'review-correct.mjs': ['correctComment'], // the review’s threads as written, so a second correction behind a held commit keeps the first (#2067)
};
