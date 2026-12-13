// What stands on a review, and what a send changes (#2217, designs/review-experience.md, “What a review offers”). Each
// reviewer, the person included, is in a state of their own on the revision on screen: nothing said, a verdict that
// stands, or comments alone. A send that would change nothing is refused by the server and not offered by the page,
// both from here.

import { PERSON } from './review-comments.mjs';

/**
 * The verdict of one reviewer that stands on a review’s revision now: approve, request_changes, or null. A comment never
 * replaces one. It ends with the revision it was said of, and when the review closes.
 * @param {any} item  the review’s item @param {string} who  an agent’s handle, or PERSON
 * @returns {string | null}
 */
export function standing(item, who) {
  if (item.closed) return null;
  const now = item.revision ?? 1;
  const theirs = (/** @type {any} */ r) => (who === PERSON ? r.person : r.handle === who) && r.revision === now;
  const said = (item.reviews ?? []).findLast((/** @type {any} */ r) => theirs(r) && r.verdict && r.verdict !== 'comment');
  if (said) return said.verdict;
  // The person’s from before theirs was kept among the reviews: their last answer’s.
  const a = who === PERSON && item.answered ? item.answer : null;
  const verdict = a?.action === 'submit' && (a.revision ?? 1) === now ? a.values?.verdict : null;
  return verdict && verdict !== 'comment' ? verdict : null;
}

/**
 * What a send would do: the verdict it’s taken with, or why it changes nothing. Words always go, and with the verdict
 * that stands they’re a comment. @param {string | null} stands  standing(), of whoever sends
 * @param {{ verdict?: string, says: boolean, settles?: boolean, asks?: boolean }} send  says: it has words, or settles or opens a
 *   thread; settles: an approval that resolves addressed comments, which is taken though one stands; asks: the sender
 *   has a comment of their own open, which already says what to change, so Request changes needs no more words
 * @returns {{ verdict?: string, nothing?: 'stands' | 'words' }}
 */
export function sendOf(stands, { verdict, says, settles = false, asks = false }) {
  if (verdict !== undefined && verdict === stands && !settles) return says ? { verdict: 'comment' } : { nothing: 'stands' };
  return says || verdict === 'approve' || (asks && verdict === 'request_changes') ? { verdict } : { nothing: 'words' };
}
