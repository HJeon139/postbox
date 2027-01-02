// Where quota code reads store.pending, by file and function, as tests/store-held-pending-sites.mjs places the rest.

export const QUOTA_PENDING = {
  // The quota marks that decide a mark or its clearing, and the persona that says whose quota it is, each maybe held
  // behind a commit (#442).
  // outOfQuota: the refused session’s own mark until now, which decides how long the next try waits (#2344).
  // placeOf: a session’s place, which decides whether a refusal’s mark holds for it (#2484). keepHolding: the moved
  // persona’s own marks, which it drops where they no longer hold (#2484).
  'turn-quota.mjs': ['quotaKey', 'sessionsOn', 'placeOf', 'outOfQuota', 'keepHolding', 'quotaMoved'],
  // The session as it is at each step of sending its refused replies again: gone, out of quota again, or with another
  // refused meanwhile (#2344). And the words of what waits behind the first turn, as written, and whether one still waits.
  'quota-again.mjs': ['newerLeft', 'newerLeft', 'sendAgain', 'goAgain', 'goAgain', 'goAgain'],
  // The line each agent marked out gets and whom it wakes: the messages its refused turn took, the asks still open, the
  // teammate that spoke last (lastSpoke), the pull requests it was watching (watchedPrs), and the thread it goes back to;
  // the agents the refusal marked, and whether each is a temporary agent, whose room isn’t told; each maybe held behind a
  // commit (#2653).
  'quota-teammates.mjs': ['underWay', 'watchedPrs', 'askedSince', 'lastSpoke', 'tellOut', 'tellOut', 'tellBack'],
  'quota-cut.mjs': ['cutOffOf'], // which refused replies still wait to go again: not one retried or dismissed behind a held commit
  // Whether a follow’s agent is out of quota, which decides whether its news is queued (#2900): read as published, a mark
  // held behind a commit would be missed, and the news queued to wait for the reset, never checked again.
  'follow-hold.mjs': ['waitsForQuota'],
  // The count of a provider’s failures in a row, which decides whether a turn tries again or stops; the wait and its
  // reply forgetWait clears, only if there is one; and whether a wait’s end, or a refused retry, still belongs to the
  // session’s wait, and whether the reply a refused retry names is still failed (retryRefused): each maybe held behind
  // a commit (#1713).
  'turn-transient.mjs': ['forgetWait', 'forgetWait', 'transientRetry', 'armRetry', 'retryRefused', 'retryRefused', 'retryNeedsPerson'],
};
