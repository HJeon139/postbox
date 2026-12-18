// The parts of the person’s long review sends a review has stored (#2217): a part sent again, as by two tabs that each
// resume the same send, or a send repeated after a lost answer, is taken once, and the second adds nothing. The item
// keeps which parts of its last few sends it has, so the check costs the same however long the review ran.

import { partOf } from '../shared/review-parts.mjs';

/** How many sends’ parts a review keeps: a send under way is one of its newest. */
const KEPT = 8;

/** Whether a review already has this part of a send. @param {any} it  the review’s item @param {unknown} part  as sent */
export function partStored(it, part) {
  const p = partOf(part);
  return Boolean(p) && (it.sendParts ?? []).some((/** @type {any} */ s) => s.send === p?.send && s.got.includes(p?.n));
}

/** The item’s patch that records a part as stored, or none for a send that came whole. @param {any} it @param {unknown} part */
export function storedPart(it, part) {
  const p = partOf(part);
  if (!p) return {};
  const kept = /** @type {any[]} */ (it.sendParts ?? []);
  const was = kept.find((s) => s.send === p.send);
  const now = { send: p.send, got: [...(was?.got ?? []), p.n] };
  return { sendParts: [...kept.filter((s) => s !== was), now].slice(-KEPT) };
}
