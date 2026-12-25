// What a turn gives of the person’s review comments (#2217): the first of a turn’s sends in full, up to TURN_COMMENTS of
// them and TURN_CHARS of their words, and for the rest of each send, the line in the conversation that keeps them, for
// read_message. Each comment’s words are given once, in its list; the event’s values keep where each is and its thread.
// The parts past what’s given are one line, however many there are, so a turn costs the same however long the send.

/** The most review comments one turn gives in full: past them, each send says where its others are read (#2217). */
export const TURN_COMMENTS = 50;
/** The most characters of their words one turn gives: half of what a turn’s entries take (TURN_INPUT.entries). */
export const TURN_CHARS = 16_000;

/** What a turn has left to give. @returns {{ n: number, chars: number }} */
export const turnBudget = () => ({ n: TURN_COMMENTS, chars: TURN_CHARS });
/** Whether a turn has given all it gives. @param {{ n: number, chars: number }} left */
export const spent = (left) => left.n <= 0 || left.chars <= 0;

/**
 * Of a review’s comments, those the turn gives in full, and how many it doesn’t. @param {any} event @param {{ n: number, chars: number }} left
 * @returns {{ given: any[], more: number }}
 */
export function givenOf(event, left) {
  const all = event.values.comments.filter((/** @type {any} */ c) => c && typeof c === 'object');
  const given = [];
  for (const c of all) {
    const length = String(c.text ?? '').length;
    if (left.n <= 0 || length > left.chars) break;
    given.push(c);
    left.n -= 1;
    left.chars -= length;
  }
  if (given.length < all.length) left.chars = Math.min(left.chars, 0);
  return { given, more: all.length - given.length };
}

/** A review event’s values as the turn gives them: its comments’ places and threads, whose words are in its list. @param {any} values @param {any[]} given */
export const valuesOf = (values, given) => ({ ...values, comments: given.map(({ text: _t, ...c }) => c) });

/** Where a send’s comments the turn didn’t give are read: its line, which keeps them. @param {any} event @param {number} more */
export const moreOf = (event, more) =>
  `${more.toLocaleString('en-US')} more ${more === 1 ? 'comment' : 'comments'} of this send: read_message { id: "${event.line ?? event.blockId}" } has ${more === 1 ? 'it' : 'them'}.`;

/** The parts of a send past what the turn gives, as one line. @param {any[]} parts  their events, in order */
export function partsLine(parts) {
  const comments = parts.reduce((n, e) => n + (Array.isArray(e.values?.comments) ? e.values.comments.length : 0), 0);
  const n = (/** @type {number} */ k) => k.toLocaleString('en-US');
  return `[Postbox] ${n(parts.length)} more ${parts.length === 1 ? 'part' : 'parts'} of this send, with ${n(comments)} comments, aren’t given here: read_message { id: "${parts[0].line ?? parts[0].blockId}" } has the first, and the rest follow it in the conversation.`;
}

const VERDICT_SAID = /** @type {Record<string, string>} */ ({ approve: 'approved', request_changes: 'asked for changes', comment: 'commented' });

/**
 * Whether an agent’s verdict was given having received the review’s pictures at its revision (#2581), as its author
 * reads it. Said, never a refusal: the verdict stands either way. Nothing for a review without pictures, or for an
 * entry from before the flag; else its line, after the event’s values (guide.mjs, eventBody). @param {any} event
 */
export function picturesLine(event) {
  const { pictures, verdict } = event.values ?? {};
  // A verdict this has no words for says nothing of pictures, rather than “undefined” (#2581 round 13).
  const said = Object.hasOwn(VERDICT_SAID, verdict) ? VERDICT_SAID[verdict] : null;
  if (!said) return '';
  const of = `the pictures of revision ${event.revision ?? 1}`;
  if (pictures === 'received') return `\n@${event.from} ${said} having received ${of}.`;
  // A backend that only gets files to open (Kiro, Antigravity): Postbox can’t see it open them.
  if (pictures === 'files-given') return `\n@${event.from} ${said} having been given ${of} as files to open, which Postbox can’t see it open.`;
  if (pictures === 'not-received') return `\n@${event.from} ${said} without having received ${of}, so it may not have looked at them.`;
  return '';
}
