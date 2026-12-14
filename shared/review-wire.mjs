// A review’s thread with only some of its comments here (#2217, designs/architecture/review-move.md, “The page”): each
// comment not here yet has its place in it, so it’s counted, folded and numbered right by the code that draws a whole
// one, and one that’s here stays where it was as the rest comes in. The server sends such a thread in a review’s first
// page, and beside an event that adds to it (server/review-part.mjs).

/** What stands for a comment that isn’t here yet. */
export const MISSING = Object.freeze({ author: '', text: '', missing: true });

/**
 * A thread as it was sent, over the one held: its state as it was sent, and each comment either has.
 * @param {any} held  or undefined @param {any} sent  with said, [its number, the comment] of those it brings
 */
export function over(held, { said, ...sent }) {
  const brought = new Map(said);
  const comments = Array.from({ length: sent.count }, (_v, i) => brought.get(i) ?? held?.comments[i] ?? MISSING);
  return { ...sent, comments };
}

/** Whether some of a thread’s comments aren’t here. @param {any} t */
export const isPartial = (t) => t.comments.includes(MISSING);
