// The pictures of a review a reader had at an earlier revision, by their bytes (#2581 round 13; the owner’s decision of
// 24 December 2026: “send only changed pictures and name the rest”). A record of one revision keeps the sha256 of each
// picture that reached its reader (shas: as an image, in names, or as a file, in filed); when the review moves on, the
// record of the new revision keeps them by hash (prior). A picture of the new revision with one of those hashes isn’t
// sent again: its turn names it as given at that revision, with the read that gives it again, and it counts as had,
// and as received where it reached the reader as an image. Only what reached the reader carries over: a picture only
// named is named again. Another scope, a backend’s conversation started over or another backend, keeps none.

/** @typedef {import('./review-picture-record.mjs').PictureRecord} PictureRecord */
/** One picture had at an earlier revision: how it reached the reader, and at which revision. @typedef {{ as: 'names' | 'filed', revision: number }} Prior */
/** A picture of this revision had at an earlier one: its name now, its hash, and how and when it came. @typedef {{ name: string, sha256: string } & Prior} Earlier */

/**
 * What a reader had at earlier revisions, by hash, for a record of `revision` in `scope`: the record’s own prior at
 * that revision, and, for an older record of the same scope, its prior with what reached the reader at its revision.
 * @param {PictureRecord | null | undefined} r @param {number} revision @param {string} scope @returns {Record<string, Prior>}
 */
export function priorOf(r, revision, scope) {
  if (!r || r.scope !== scope || r.revision > revision) return {};
  if (r.revision === revision) return r.prior ?? {};
  const shas = r.shas ?? {};
  /** @type {[string, Prior][]} */
  const mine = [
    ...(r.filed ?? []).map((n) => /** @type {[string, Prior]} */ ([shas[n], { as: 'filed', revision: r.revision }])),
    ...r.names.map((n) => /** @type {[string, Prior]} */ ([shas[n], { as: 'names', revision: r.revision }])),
  ];
  return { ...(r.prior ?? {}), ...Object.fromEntries(mine.filter(([s]) => s)) };
}

/**
 * The pictures of the review’s current revision its reader had at an earlier one, by hash, and hasn’t been told of at
 * this one yet (they aren’t in the record’s names or filed). @param {PictureRecord | null | undefined} r @param {any} it
 * @param {string} scope @returns {Earlier[]}
 */
export function earlierOf(r, it, scope) {
  const prior = priorOf(r, it.revision ?? 1, scope);
  if (!Object.keys(prior).length) return [];
  const now = r?.revision === (it.revision ?? 1) ? r : null;
  const told = new Set([...(now?.names ?? []), ...(now?.filed ?? [])]);
  return (it.files ?? [])
    .filter((/** @type {any} */ f) => String(f.type ?? '').startsWith('image/') && f.sha256 && Object.hasOwn(prior, f.sha256) && !told.has(String(f.name)))
    .map((/** @type {any} */ f) => ({ name: String(f.name), sha256: f.sha256, ...prior[f.sha256] }));
}

/** The record’s shas with these pictures’ hashes added. @param {PictureRecord} r @param {{ name: string, sha256?: string }[]} pictures */
export const withShas = (r, pictures) => {
  const add = pictures.filter((p) => p.sha256).map((p) => [p.name, /** @type {string} */ (p.sha256)]);
  return add.length ? { shas: { ...(r.shas ?? {}), ...Object.fromEntries(add) } } : {};
};
