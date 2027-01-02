// A review read whole (#2217): every comment by its thread, and what each revision kept, in one pass over its journal.
// Only the tests read one today (tests/review-whole-read.mjs); a page reads only its own (server/review-paged.mjs).

import { readJournal } from './review-journal.mjs';
import { commentOf } from './review-part.mjs';

/**
 * Every comment of a review by its thread, and what each revision kept, in one pass over the journal: read one by one,
 * a long review’s take many times as long. @param {import('./review-journal.mjs').Io} io
 * @param {import('./review-store.mjs').Book} book
 */
export async function wholeReview(io, { index, path, moving }) {
  /** @type {Map<string, any[]>} */
  const comments = new Map();
  /** @type {Map<number, import('./review-index.mjs').Run[]>} */
  const kept = new Map();
  const take = (/** @type {any} */ line) => {
    if (line.k === 'r') kept.set(line.r, line.kept);
    if (line.k !== 'c' || !index.threads.has(line.t)) return;
    const of = comments.get(line.t) ?? [];
    comments.set(line.t, of);
    of.push(commentOf(line));
  };
  if (moving.length) for (const row of moving.toString().trimEnd().split('\n')) take(JSON.parse(row));
  else await readJournal(io, path, index.size, take);
  return { comments, kept };
}
