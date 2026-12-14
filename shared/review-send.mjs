// What a review takes of a send, whoever sends it (#2217, designs/review-cases.md, “What a review offers”): the server
// refuses by it, and the page’s controls offer by it.

const APPROVE = 'approve';
const CHANGES = 'request_changes';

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
  return says || verdict === APPROVE || (asks && verdict === CHANGES) ? { verdict } : { nothing: 'words' };
}
