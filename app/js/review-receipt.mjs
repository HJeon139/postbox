// What the person’s earlier answer was, once the agent revised the review after it (#518): an approval of an earlier draft
// vanished when the draft changed, and the person couldn’t tell whether it counted. The review bar says it.

import { timeOf } from './dom.mjs';

const VERDICT_WORDS = { approve: 'approved', request_changes: 'asked for changes to', comment: 'commented on' };
/** What a verdict did, as a word: an own key only, never one an object inherits. @param {any} v */
export const verdictDid = (v) => (Object.hasOwn(VERDICT_WORDS, v) ? VERDICT_WORDS[/** @type {keyof typeof VERDICT_WORDS} */ (v)] : 'answered');

/** “You approved revision 1 at 1:20 AM”, or null with no earlier answer, or once answered again. @param {any} item  the review’s item */
export function answerReceipt(item) {
  const prior = item.priorAnswer;
  if (!prior || item.answered) return null;
  const did = prior.action === 'dismiss' ? 'dismissed' : verdictDid(prior.verdict);
  return `You ${did} revision ${prior.revision} at ${timeOf(prior.at)}`;
}
