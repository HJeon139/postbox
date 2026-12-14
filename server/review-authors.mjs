// Who wrote a review thread’s comments, as the rule since #1143 reads them: the person, or an agent’s @handle.

import { author } from '../shared/review-comments.mjs';
import { cutText } from '../shared/text-parts.mjs';

/** Whether a comment’s author fits the rule: the person, or an agent’s @handle. @param {any} c */
const fits = (c) => {
  /** @type {string[]} */
  const errs = [];
  author(c?.author, 'author', errs);
  return errs.length === 0;
};

/**
 * A review stored before the author rule (#1143) may hold a comment whose author isn’t `you` or an @handle, such as
 * the demo’s mock writing “You”. Only the block’s own agent could write one, through show_block or update_block
 * (review_block always wrote its @handle), so each reads as that agent’s: never as the person’s. The item as it is
 * when every author fits, so a review written since costs one pass over its comments.
 * @param {any} it  the block item
 */
export function ownedAuthors(it) {
  const threads = it.block.threads ?? [];
  if (threads.every((t) => t.comments.every(fits))) return it;
  const own = `@${it.handle}`;
  const owned = threads.map((t) => ({ ...t, comments: t.comments.map((c) => (fits(c) ? c : { ...c, author: own })) }));
  return { ...it, block: { ...it.block, threads: owned } };
}

/** The longest author a refusal quotes back. */
const QUOTED = 60;

/**
 * The first author of a new review’s comments that isn’t its agent’s own @handle, as a refusal names it (empty when
 * a comment has none), or null when every comment is the agent’s (#1177, #1208).
 * @param {any} block @param {string} handle
 */
export function otherAuthor(block, handle) {
  const threads = Array.isArray(block?.threads) ? block.threads : [];
  for (const t of threads) {
    const comments = Array.isArray(t?.comments) ? t.comments : [];
    const other = comments.find((c) => c?.author !== `@${handle}`);
    if (!other) continue;
    if (typeof other?.author !== 'string') return '';
    return other.author.length > QUOTED ? `${cutText(other.author, QUOTED - 1)}…` : other.author;
  }
  return null;
}
