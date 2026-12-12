// A reply in a review's thread (#2216): one in a resolved or outdated thread reopens it, whoever replies
// (designs/architecture/review-threads.md, “Reopening a finished thread”). One whose text is gone goes back on its quote
// only where the draft has it exactly once; otherwise it's open with its outdated record kept, so it stays under the
// review bar with the text it was on, and never sits on other text without a sign.

import { hasLeft } from '../shared/review-comments.mjs';
import { findQuote } from '../shared/review-diff.mjs';

/**
 * The thread with a reply added, open again if it had finished. An addressed one stays so: its starter settles it.
 * @param {any} t @param {{ author: string, text: string }} comment @param {string | undefined} content  the draft now
 */
export function repliedIn(t, comment, content) {
  const said = { ...t, comments: [...t.comments, comment] };
  if (t.status !== 'resolved' && !hasLeft(t)) return said;
  const open = { ...said, status: 'open' };
  if (!t.outdated || typeof t.quote !== 'string' || typeof content !== 'string') return open;
  // Where it was means nothing across revisions, so no line is near: only a quote there exactly once is found.
  const at = findQuote(content, t.quote, Number.NEGATIVE_INFINITY);
  if (!at) return open;
  const { outdated: _o, ...back } = open;
  return { ...back, ...at };
}
