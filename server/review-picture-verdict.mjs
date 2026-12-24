// Whether a reviewer had received a review’s pictures when it gave its verdict (#2581’s second half, the owner’s
// decision of 24 December 2026), kept on the verdict’s entry (review-comments.mjs, designs/review-state.md, “pictures”).
// It only says so: a verdict is never refused or held for it, as the owner ruled before.

import { receivedOf } from './review-picture-had.mjs';

/** The names of a review’s pictures at its current revision: its image files, whether or not their bytes are still here. @param {any} it */
const pictureNames = (it) =>
  (it.files ?? []).filter((/** @type {any} */ f) => String(f.type ?? '').startsWith('image/')).map((/** @type {any} */ f) => String(f.name));

/**
 * Whether a reviewer’s session had received a review’s pictures at the revision its verdict is on, the one on screen
 * (a verdict lands on no other, review-comments.mjs, staleReview): 'received' when every picture of that revision is in
 * what the session received (receivedOf: what reached its agent, what its running turn carried, or a read in it
 * returned, never one it was only named, with why it can’t come), 'not-received' when any isn’t, and 'none' for a
 * review with no pictures. @param {any} rt @param {any} se @param {any} it @returns {'received' | 'not-received' | 'none'}
 */
export function picturesReceived(rt, se, it) {
  const names = pictureNames(it);
  if (!names.length) return 'none';
  const got = receivedOf(rt, se, it);
  return names.every((n) => got?.has(n)) ? 'received' : 'not-received';
}
