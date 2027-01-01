// What a review’s revisions kept of the text before each (#2217): the runs of lines a revision’s line says it kept, which
// carry a finished thread’s place onto a later text (server/review-moves.mjs).

/** @typedef {import('./review-index.mjs').Run} Run @typedef {import('./review-index.mjs').Span} Span */

/**
 * What each revision after one kept, up to another. spans rejects, with nothing changed, when a line can’t be read.
 * @param {import('./review-index.mjs').ReviewIndex} index @param {(of: Span[]) => Promise<any[]>} spans @param {number} after
 * @param {number} to @returns {Promise<Run[][] | null>}
 */
export async function keptSince(index, spans, after, to) {
  const of = [];
  for (let r = after + 1; r <= to; r++) of.push(index.revisions.get(r));
  const lines = await spans(of.filter((span) => span !== undefined));
  return allKept(
    of.map((span) => span && lines.shift().kept),
    index.lost,
  );
}

/**
 * What revisions kept, in order, given what their lines say. One with no line changed no text, as an app’s new code doesn’t
 * (app-review.mjs), so it kept all of it; but in a journal that lost lines, nobody can say which, so it’s null.
 * @param {(Run[] | undefined)[]} said @param {number} lost @returns {Run[][] | null}
 */
export function allKept(said, lost) {
  if (lost && said.includes(undefined)) return null;
  return said.map((runs) => runs ?? [[1, 1, Number.MAX_SAFE_INTEGER]]);
}
