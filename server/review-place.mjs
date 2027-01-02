// Where a review’s comments are: whether a new one’s place is in the draft, and where a revision leaves a stored one
// (#2213, designs/review-experience.md, “Older revisions”).

import { ANCHOR, commentErrors, OUTDATED, quoteOf } from '../shared/review-comments.mjs';
import { excerptOf, splitLines } from '../shared/review-diff.mjs';
import { places } from '../shared/review-follow.mjs';
import { regionClashes, sameRegion } from '../shared/review-regions.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { howToPlace } from './review-picture-place.mjs';

/**
 * Why a comment doesn’t fit this block: a line it doesn’t have, a quote that isn’t the text there, an app review
 * without an anchor, a region on a review that isn’t of an app, or a thread it doesn’t have.
 * @param {any} b @param {any} c @param {number} i @param {() => string[]} [linesOf]  the draft’s, split once for many comments
 * @param {number[]} [shown]  the lines that show the picture its anchor names
 */
export function placeError(b, c, i, linesOf = () => splitLines(b.content), shown = []) {
  if (!c || typeof c !== 'object') return [];
  if (c.threadId !== undefined) return (b.threads ?? []).some((t) => t.id === c.threadId) ? [] : [`comments[${i}]: there’s no thread ${c.threadId} on it.`];
  if (b.format === 'app') return c.anchor === undefined ? [`comments[${i}]: an app review’s comment names a part of the app as anchor.`] : [];
  if (c.region !== undefined) return [`comments[${i}]: only a comment on an app marks a region; a ${b.format} review’s comment is on a line.`];
  if (c.line === undefined) return [`comments[${i}]: a ${b.format} review’s comment is on a line. ${howToPlace(c, shown)}`];
  const lines = linesOf();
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
 * A review that changes format has nothing of what its threads were on, an app’s parts or a text’s lines, so each is outdated.
 * @param {any} existing @param {any} block @returns {(t: any) => any}
 */
export function placedIn(existing, block) {
  const from = existing.block.content;
  const revision = existing.revision ?? 1;
  const isApp = (/** @type {any} */ b) => b.format === 'app';
  if (isApp(existing.block) !== isApp(block)) {
    const lines = splitLines(from);
    const part = (/** @type {any} */ t) => ({ excerpt: t.anchor ?? '', row: 0 });
    // A region goes with the app it was on: the catalog takes one only there. Its name stays, as the thread’s anchor.
    return ({ region: _r, ...t }) =>
      goneAt(t, { revision, ...(isApp(block) && typeof t.line === 'number' ? excerptOf(lines, t.line, t.endLine ?? t.line) : part(t)) });
  }
  if (isApp(block) || from === block.content) return (t) => t;
  const { at } = places(from, block.content);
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

/** A place in a text. An app’s is a part, by its anchor, and a region of it. */
const LINES = Object.keys(ANCHOR);

/** The fields of a place that a review of this format has: a part of an app, or lines of a text. @param {any} block @param {Record<string, any>} place */
export function placeFor(block, place) {
  // A region on a text is kept, so placeError says what’s wrong with it.
  const other = block.format === 'app' ? LINES : ['anchor'];
  return Object.fromEntries(Object.entries(place).filter(([k]) => !other.includes(k)));
}

/**
 * Whether an entry’s place is another than a thread’s: its line or part, and its quote or region where both have one.
 * An entry with no place of the review’s kind names none. @param {any} block @param {Record<string, any>} place @param {any} t
 */
export function isElsewhere({ format }, place, t) {
  if (format !== 'app') return place.line !== undefined && (place.line !== t.line || Boolean(place.quote && t.quote && place.quote !== t.quote));
  if (place.anchor === undefined) return false;
  return place.anchor !== t.anchor || Boolean(place.region && !(t.region && sameRegion(place.region, t.region)));
}

/**
 * Why a new comment can’t go where an author’s entry says, or null: what a reviewer’s is checked for, and a region’s name
 * that another thread has. @param {any} block  the review as the update leaves it @param {Record<string, any>} place
 * @param {any[]} threads  those on it @param {() => string[]} linesOf  the draft’s lines
 */
export function newPlaceError(block, place, threads, linesOf) {
  const c = /** @type {Record<string, any>} */ ({ ...place, text: 'x' });
  // With no place of the review’s kind, what it lacks is the review’s to say.
  const shape = c.line === undefined && c.anchor === undefined ? [] : commentErrors(c, 'comments[0]');
  const [why] = [...shape, ...placeError(block, c, 0, linesOf)];
  if (why) return why.replace(/^comments\[0\]: /, '');
  return place.region && regionClashes([...threads, place]).length ? `${place.anchor} is another comment’s region; give this one the next number.` : null;
}
