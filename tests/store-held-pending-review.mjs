// The store.pending reads of server/review-*.mjs, by file and function, with the reason each read decides a write,
// spread into tests/store-held-pending-sites.mjs’s PENDING.

/** store.pending reads in a review’s own modules. */
export const REVIEW_PENDING = {
  // The open reviews of an app whose code changed, as written: each, its author and what its update leaves (#2221); and
  // whether new code would revise one, which refuses it between turns before it’s written (#2146).
  'app-review.mjs': ['reviewsOf', 'reviewsOf', 'revisedOf', 'wouldRevise', 'reviseReviews', 'reviseReviews', 'reviseReviews'],
  'app-service.mjs': ['updateApp'], // the app whose reviews are read before it changes, maybe shown behind a held commit (#2217)
  // The agent, its peers and the last message as written decide whether a private check can still follow (#2824).
  'review-note.mjs': ['canAsk', 'reviewNote', 'reviewNote', 'reviewNote'],
  'review-comments.mjs': ['record', 'find'], // review_block writes the block’s threads, so it reads them as written: an author’s held reply stays (#2214); and the review it leaves, for its answer (#2221)
  'review-copies.mjs': ['placeAhead', 'place', 'place', 'tidy'], // the review’s files and its conversation as written: a copy a held write names isn’t removed (#2219), and none is placed ahead into a folder a delete set aside (#2602)
  // The session as held writes leave it: what a reviewer got, its asks and whether a turn for them waits, the records a
  // restart drops, whether a turn holds any to settle or give back, and whether an open ask still owes a waiting
  // follow-up; and the review as written, for whether it moved on while a turn fitted it (#2581).
  'review-picture-had.mjs': ['sessionOf'],
  'review-pictures.mjs': ['handedOff'],
  'review-picture-asks.mjs': ['sessionNow'],
  'review-picture-settle.mjs': ['pendingDropped'],
  'review-picture-named.mjs': ['namedOnly'], // whether the reader’s next turn carries the pictures, as a read this tick may have asked (#2931)
  'review-picture-record.mjs': ['followUpOwed', 'picturesReattached', 'picturesBack'],
  'review-picture-grants.mjs': ['tidyTyped'], // the review as written: a typed copy a held write names isn’t removed (#2581)
  'message-attachments.mjs': ['reviewPicturePath'], // the review as written: a review picture’s path is one of the files it shows (#2581)
  'review-change.mjs': ['write'], // the review as it’s written over, for what a change leaves as it is (#2217)
  'review-updated.mjs': ['updateReview'], // the review as a temporary agent’s update is written, which may name it as a reviewer meanwhile (#2417)
  'review-revisions.mjs': ['keepTextAhead'], // the review as written, so a text isn’t written ahead into a folder a delete set aside (#2602)
  'review-pass.mjs': ['moveReviews'], // that a review is still inline as its move is sent (#2217)
  'review-correct.mjs': ['correctComment'], // that it’s a review, which may be shown behind a held commit; its threads come in its turn (#2217)
  // whether a waiting re-review has anything left for its agent, and the review whose stopped wake is recorded on it, each
  // maybe written behind a held commit; and the review an author is to hear of, as it is now
  'review-rereview.mjs': ['dropSpent', 'dropSpent', 'dropSpent', 'reviewStopped', 'removedTells'],
  // Who a review waits on (#2221), all as written: who is asked decides a write, and an ask, a verdict or a list may be held
  // behind a commit. The review an update leaves; each review an agent leaves, before and after; the sessions asked.
  'review-kept.mjs': ['keptReview'],
  // and, once its last required agent left, whom to tell (#2545): its author, or the agent that started it, by its persona,
  // its session or the conversation’s record of who closed it, up the chain past starters that are closing or gone, any of
  // which a closing child may hold behind a commit; and an author whose close failed, with the reviews it was to tell of;
  // and, once a reviewer’s removal succeeded, each review it left, as written
  'review-required.mjs': [
    'reviewsIn',
    'openReviewsIn',
    'reviewAt',
    'reviewerLeft',
    'leaveReview',
    'tellLeft',
    'authorStayed',
    'authorStayed',
    'handoffOf',
    'starterOf',
    'starterOf',
    'byPersona',
    'byPersona',
  ],
  'review-stands.mjs': ['stuckSays', 'conversationOf'],
  'review-turns.mjs': ['authorOf', 'ask', 'inHand', 'askedStill', 'askedStill', 'stillOpen', 'checkAsks', 'checkAsks'], // and the state of each open ask’s entry
  'review-status.mjs': ['setThreadStatus'], // that it’s a review, as review-correct.mjs reads it (#2215)
  'review-store.mjs': ['all', 'all', 'all', 'all'], // a review’s change and its index, from the item as written: in #change, #mustTake and #book, filed under all (#2217)
};
