// Whether a reviewer had received a review’s pictures when it gave its verdict (#2581’s second half, the owner’s
// decision of 24 December 2026), kept on the verdict’s entry (review-comments.mjs, designs/review-state.md, “pictures”).
// It only says so: a verdict is never refused or held for it, as the owner ruled before.

import { filedOf, receivedOf } from './review-picture-had.mjs';

/** The names of a review’s pictures at its current revision: its image files, whether or not their bytes are still here. @param {any} it */
const pictureNames = (it) =>
  (it.files ?? []).filter((/** @type {any} */ f) => String(f.type ?? '').startsWith('image/')).map((/** @type {any} */ f) => String(f.name));

/**
 * Whether a reviewer’s session had a review’s pictures at the revision its verdict is on: 'received' when it had each
 * as an image (receivedOf), 'files-given' when some only as a file to open (filedOf), 'not-received' when it lacked
 * any, an only-named one included, and 'none' with no pictures (designs/architecture/review-pictures.md, “The
 * verdict’s flag”).
 * @param {any} rt @param {any} se @param {any} it @returns {'received' | 'files-given' | 'not-received' | 'none'}
 */
export function picturesReceived(rt, se, it) {
  const names = pictureNames(it);
  if (!names.length) return 'none';
  const got = receivedOf(rt, se, it);
  if (names.every((n) => got?.has(n))) return 'received';
  const given = filedOf(rt, se, it);
  return names.every((n) => given?.has(n)) ? 'files-given' : 'not-received';
}
