// The review bar’s line of text: the person’s drafts, and what they said last. Each reviewer’s verdict is in the line
// under the header (review-standing.mjs). Moved out of app/js/review-threads.mjs, which had reached its length limit.

import { plural } from './dom.mjs';
import { stands } from './review-offers.mjs';
import { answerReceipt } from './review-receipt.mjs';

/** @param {any} item @param {any} d  the review’s local answer @param {any[]} threads  those the draft shows */
export function barText(item, d, threads) {
  const said = [
    d.comments.length ? plural(d.comments.length, 'draft comment') : '',
    // Their last send says the verdict itself, beside this; a comment sent since doesn’t.
    item.answer?.values?.verdict === 'comment' ? stands(item) : '',
    answerReceipt(item) ?? '',
  ];
  return said.filter(Boolean).join(' · ') || (threads.length ? '' : 'No comments yet');
}
