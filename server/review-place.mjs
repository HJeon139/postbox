// Where a review’s comments are: whether a new one’s place is in the draft, and where a revision leaves a stored one
// (#2213, designs/review-experience.md, “Older revisions”).

import { OUTDATED, quoteOf } from '../shared/review-comments.mjs';
import { excerptOf, splitLines } from '../shared/review-diff.mjs';
import { places } from '../shared/review-follow.mjs';
import { cutText } from '../shared/text-parts.mjs';

/**
 * Why a comment doesn’t fit this block: a line it doesn’t have, a quote that isn’t the text there, an app review
 * without an anchor, a region on a review that isn’t of an app, or a thread it doesn’t have.
 * @param {any} b @param {any} c @param {number} i
 */
export function placeError(b, c, i) {
  if (!c || typeof c !== 'object') return [];
  if (c.threadId !== undefined) return (b.threads ?? []).some((t) => t.id === c.threadId) ? [] : [`comments[${i}]: there’s no thread ${c.threadId} on it.`];
  if (b.format === 'app') return c.anchor === undefined ? [`comments[${i}]: an app review’s comment names a part of the app as anchor.`] : [];
  if (c.region !== undefined) return [`comments[${i}]: only a comment on an app marks a region; a ${b.format} review’s comment is on a line.`];
  const lines = splitLines(b.content);
  if (c.line === undefined) return [`comments[${i}]: a ${b.format} review’s comment is on a line.`];
  if (c.line > lines.length || (c.endLine ?? c.line) > lines.length) return [`comments[${i}]: the draft has ${lines.length} lines.`];
  if (c.quote === undefined) return [];
  const long = (n) => (lines[n - 1] ?? '').length;
  if (c.col > long(c.line) || c.endCol > long(c.endLine))
    return [`comments[${i}]: line ${c.col > long(c.line) ? c.line : c.endLine} has ${long(c.col > long(c.line) ? c.line : c.endLine)} characters.`];
  const there = quoteOf(lines, c);
  return there === c.quote
    ? []
    : [`comments[${i}]: its quote isn’t the text at those columns, which is “${cutText(there, 120)}”. Send the text as it is there.`];
}

/**
 * Where the update puts each stored thread: on its text in the new one (follow), or outdated. Unchanged text moves none.
 * A review that changes format has nothing of what its threads were on: an app’s parts, or a text’s lines.
 * @param {any} existing @param {any} block @returns {(t: any) => any}
 */
export function placedIn(existing, block) {
  const from = existing.block.content;
  const revision = existing.revision ?? 1;
  if (from === block.content) return (t) => t;
  if (typeof from !== 'string') return (t) => (typeof t.line === 'number' ? t : goneAt(t, { revision, excerpt: t.anchor ?? '', row: 0 }));
  const { at } = typeof block.content === 'string' ? places(from, block.content) : { at: () => null };
  const was = splitLines(from);
  return (t) => follow(t, { at, was, revision });
}

/**
 * A thread moved from one text to the next (#2213), to the place a draft there goes to (places, review-follow.mjs). One
 * whose text is gone is outdated: it keeps its place on the revision it was on, with an excerpt of the text there, and
 * is never moved onto other text. Once outdated, it stays where it was.
 * @param {any} t @param {{ at: (t: any) => any, was: string[], revision: number }} texts  where the revision puts a
 *   comment, the old text’s lines, and its revision
 */
function follow(t, { at, was, revision }) {
  if (typeof t.line !== 'number' || t.outdated) return t;
  const place = at(t);
  if (place) return { ...t, ...place };
  return goneAt(t, { revision, ...excerptOf(was, t.line, t.endLine ?? t.line) });
}

/** A thread whose text is gone, with the record of it: outdated, unless it was settled. Once so, it stays. @param {any} t @param {any} outdated */
const goneAt = (t, outdated) => (t.outdated ? t : { ...t, status: t.status === 'resolved' ? t.status : OUTDATED, outdated });
