// The review bar’s line of text: how many threads are open, the person’s drafts, and who said what of the draft as a
// whole. Moved out of app/js/review-threads.mjs, which had reached its length limit.

import { plural } from './dom.mjs';
import { stands } from './review-offers.mjs';
import { answerReceipt, verdictDid } from './review-receipt.mjs';

/**
 * Each reviewer’s newest verdict but a plain comment’s, with the revision it’s on (#133): “critic asked for changes to
 * revision 8”. The revision menu has the older ones. @param {any} item
 */
function verdictsOf(item) {
  const by = new Map();
  // The person’s own review (#1143) is their answer, not a reviewer’s.
  for (const r of item.reviews ?? []) if (!r.person && r.verdict && r.verdict !== 'comment') by.set(r.handle, r);
  return [...by.values()].map((r) => `${r.handle} ${verdictDid(r.verdict)} revision ${r.revision}`);
}

/** @param {any} item @param {any} d  the review’s local answer @param {any[]} threads  those the draft shows */
export function barText(item, d, threads) {
  const open = threads.filter((t) => t.status === 'open').length;
  const said = [
    open ? `${open} open` : '',
    d.comments.length ? plural(d.comments.length, 'draft comment') : '',
    ...verdictsOf(item),
    // Their last send says the verdict itself, beside this; a comment sent since doesn’t.
    item.answer?.values?.verdict === 'comment' ? stands(item) : '',
    answerReceipt(item) ?? '',
  ];
  return said.filter(Boolean).join(' · ') || (threads.length ? '' : 'No comments yet');
}
