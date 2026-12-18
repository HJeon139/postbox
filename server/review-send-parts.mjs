// The parts of the person’s long review sends a review has stored (#2217): a part sent again, as by two tabs that each
// resume the same send, or a send repeated after a lost answer, is taken once, and the second adds nothing. One numbered
// as a part it has, but with other comments, is refused: taking it as in already would drop words the review never
// stored. The item keeps which parts of its last few sends it has, each with a digest of its comments, so the check costs
// the same however long the review ran.

import { createHash } from 'node:crypto';
import { partOf } from '../shared/review-parts.mjs';

/** How many sends’ parts a review keeps: a send under way is one of its newest. */
const KEPT = 8;

/** A digest of a part’s comments: where each is and what it says. @param {unknown} comments */
const digestOf = (comments) =>
  createHash('sha256')
    .update(JSON.stringify(comments ?? []))
    .digest('base64url')
    .slice(0, 16);

/**
 * Whether a review has this part of a send already: the same, with the same comments; other, with others; or none.
 * @param {any} it  the review’s item @param {{ part?: unknown, comments?: unknown }} values  as sent @returns {'same' | 'other' | null}
 */
export function partStored(it, { part, comments }) {
  const p = partOf(part);
  if (!p) return null;
  const got = (it.sendParts ?? []).find((/** @type {any} */ s) => s.send === p.send)?.got.find((/** @type {any} */ [n]) => n === p.n);
  if (!got) return null;
  return got[1] === digestOf(comments) ? 'same' : 'other';
}

/** The item’s patch that records a part as stored, or none for a send that came whole. @param {any} it @param {{ part?: unknown, comments?: unknown }} values */
export function storedPart(it, { part, comments }) {
  const p = partOf(part);
  if (!p) return {};
  const kept = /** @type {any[]} */ (it.sendParts ?? []);
  const was = kept.find((s) => s.send === p.send);
  const now = { send: p.send, got: [...(was?.got ?? []), [p.n, digestOf(comments)]] };
  return { sendParts: [...kept.filter((s) => s !== was), now].slice(-KEPT) };
}
