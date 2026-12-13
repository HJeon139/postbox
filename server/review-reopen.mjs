// A reply in a review's thread (#2216): one in a resolved or outdated thread reopens it, whoever replies
// (designs/architecture/review-threads.md, “Reopening a finished thread”). One whose text is gone goes back on its quote
// only where the draft has it exactly once; otherwise it's open with its outdated record kept, so it stays under the
// review bar with the text it was on, and never sits on other text without a sign.

import { hasLeft } from '../shared/review-comments.mjs';
import { findQuote } from '../shared/review-diff.mjs';

/** Whether a thread has finished: settled, or its text gone. An addressed one hasn’t: its starter settles it. @param {any} t */
export const finished = (t) => t.status === 'resolved' || hasLeft(t);

/**
 * The thread with a reply added, open again if it had finished.
 * @param {any} t @param {{ author: string, text: string }} comment @param {string | undefined} content  the draft now
 */
export function repliedIn(t, comment, content) {
  const said = { ...t, comments: [...t.comments, comment] };
  return finished(t) ? reopened(said, content) : said;
}

/** A finished thread open again, back on its quote where the draft has it once. @param {any} t @param {string | undefined} content */
export function reopened(t, content) {
  const open = { ...t, status: 'open' };
  if (!t.outdated || typeof t.quote !== 'string' || typeof content !== 'string') return open;
  // Where it was means nothing across revisions, so no line is near: only a quote there exactly once is found.
  const at = findQuote(content, t.quote, Number.NEGATIVE_INFINITY);
  if (!at) return open;
  const { outdated: _o, ...back } = open;
  return { ...back, ...at };
}

/**
 * The threads a review opens again, as its author hears them: those it names, and each finished one its reply opened.
 * @param {any[]} before  the review’s threads as they were @param {any[]} threads  as the review leaves them @param {string[]} named
 */
export function openedAgain(before, threads, named) {
  const done = new Set(before.filter(finished).map((t) => t.id));
  return [...named, ...threads.filter((t) => t.status === 'open' && done.has(t.id) && !named.includes(t.id)).map((t) => t.id)];
}
