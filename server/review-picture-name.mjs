// What a review picture’s typed copy is called (server/review-picture-files.mjs): short, as an agent that opens it from a
// script types its path again (designs/architecture/review-pictures.md, “A path an agent can copy”).

/**
 * A copy’s name, without its extension: the first revision that had these bytes, then their number among its files,
 * such as 2-1. So a picture keeps its name while it’s unchanged, and a name never comes to mean another picture: what
 * the item recorded of a revision’s files never changes, those it no longer keeps included. Files with the same bytes
 * share one. Null for bytes no revision had.
 * @param {any} item  the review, as it is or at an earlier revision (atRevision) @param {string} sha256
 * @returns {string | null}
 */
export function typedName(item, sha256) {
  let from = 1;
  // A revision’s files are recorded only where the next one’s differ (review-revisions.mjs, filesOf).
  for (const e of (item.past ?? []).filter((/** @type {any} */ p) => p.files !== undefined)) {
    const name = nameIn(
      e.files.map((/** @type {any[]} */ [, , sha]) => sha),
      sha256,
      from,
    );
    if (name) return name;
    from = e.revision + 1;
  }
  return nameIn(
    (item.files ?? []).map((/** @type {any} */ f) => f.sha256),
    sha256,
    from,
  );
}

/** Its name among the files a revision started with, or null. @param {string[]} files  their hashes @param {string} sha256 @param {number} revision */
function nameIn(files, sha256, revision) {
  const at = [...new Set(files)].indexOf(sha256);
  return at < 0 ? null : `${revision}-${at + 1}`;
}
