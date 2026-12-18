// What a turn gives of the person’s review comments (#2217): the first TURN_COMMENTS of a turn’s sends in full, and for
// the rest of each send, the line in the conversation that keeps them, for read_message. Moved from adapters/guide.mjs.

/** The most review comments one turn gives in full: past them, each send says where its others are read (#2217). */
export const TURN_COMMENTS = 50;

/**
 * Of a review’s comments, those the turn gives in full, and how many it doesn’t. @param {any} event @param {{ n: number }} left
 * @returns {{ given: any[], more: number }}
 */
export function givenOf(event, left) {
  const all = event.values.comments.filter((/** @type {any} */ c) => c && typeof c === 'object');
  const given = all.slice(0, Math.max(0, left.n));
  left.n -= given.length;
  return { given, more: all.length - given.length };
}

/** Where a send’s comments the turn didn’t give are read: its line, which keeps them. @param {any} event @param {number} more */
export const moreOf = (event, more) =>
  `${more.toLocaleString('en-US')} more ${more === 1 ? 'comment' : 'comments'} of this send: read_message { id: "${event.line ?? event.blockId}" } has ${more === 1 ? 'it' : 'them'}.`;
