// An inline review’s threads as the lines of a journal (#2217, designs/architecture/review-threads.md): what a move
// writes, so the index those lines make says of each thread what the item said.

import { PERSON } from '../shared/review-comments.mjs';
import { splitLines } from '../shared/review-diff.mjs';
import { BATCH, oldText, yieldTurn } from './review-moves.mjs';

/**
 * @typedef {import('./review-index.mjs').Line} Line
 * @typedef {import('./review-index.mjs').Change} Change
 * @typedef {import('./review-index.mjs').Place} Place
 */

const LINES = ['line', 'col', 'endLine', 'endCol'];
const PLACE = [...LINES, 'quote', 'anchor', 'region'];
/** @param {any} from @param {string[]} keys @returns {Place} */
const pick = (from, keys) => Object.fromEntries(keys.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
/** Where a thread is, of its other fields. @param {any} t */
export const placeOf = (t) => pick(t, PLACE);

/**
 * Which person started each of the person’s threads, by the first entry of a person Postbox knows by name that has it:
 * the journal keeps it, so `reviews` can let a finished one go (#2217). @param {any[] | undefined} reviews @returns {Map<string, string>}
 */
function startersIn(reviews) {
  /** @type {Map<string, string>} */
  const whose = new Map();
  for (const r of reviews ?? []) if (r.person && r.personId) for (const id of r.threads ?? []) if (!whose.has(id)) whose.set(id, r.personId);
  return whose;
}

/** The threads of an inline review as journal lines, in the order they were started. @param {any} item  as its rules read it (inlineReview) @returns {Promise<Line[]>} */
export async function linesOf(item) {
  const revision = item.revision ?? 1;
  const text = splitLines(item.block.content);
  const filed = filedIn(item.past ?? []);
  const whose = startersIn(item.reviews);
  const threads = item.block.threads ?? [];
  /** @type {Line[]} */
  const lines = [];
  for (let i = 0; i < threads.length; i += BATCH) {
    if (i) await yieldTurn();
    /** @type {[string, Change][]} */
    const ch = [];
    for (const t of threads.slice(i, i + BATCH)) {
      const place = placeOf(t);
      const was = filed.get(t.id);
      const person = t.comments[0]?.author === PERSON ? whose.get(t.id) : undefined;
      const started = { p: { ...place, ...was?.place }, on: was?.revision ?? revision, ...(person ? { w: person } : {}) };
      lines.push(...commentLines(t, started, t.comments));
      const now = { p: place, on: t.outdated?.revision ?? revision };
      if (was || now.on !== started.on) ch.push([t.id, now]);
      for (const change of statusOf(t, place, { revision, text })) ch.push([t.id, change]);
    }
    if (ch.length) lines.push({ k: 's', r: revision, ch });
  }
  return lines;
}

/** Where each thread a revision’s record names was started: that revision, and its place there. @param {any[]} past */
function filedIn(past) {
  /** @type {Map<string, { revision: number, place: Place }>} */
  const filed = new Map();
  for (const { revision, threads } of past) for (const t of threads) filed.set(t.id, { revision, place: pick(t, LINES) });
  return filed;
}

/** Comments of a thread as lines; started is what the first says of a thread they start. @param {any} t @param {{ p: Place, on: number } | null} started @param {any[]} comments @returns {Line[]} */
export const commentLines = (t, started, comments) =>
  comments.map((/** @type {any} */ c, /** @type {number} */ i) => ({
    k: 'c',
    t: t.id,
    a: c.author,
    x: c.text,
    ...(c.edited ? { e: true } : {}),
    ...(c.id ? { i: c.id } : {}),
    ...(i ? {} : started),
  }));

/**
 * What makes a thread just started the status it has. One whose text went is outdated first, whatever it is now, so it
 * keeps its old text, and the index knows it isn’t on its own.
 * @param {any} t @param {Place} place @param {{ revision: number, text: string[] }} now @returns {Change[]}
 */
function statusOf({ status, outdated }, place, { revision, text }) {
  if (outdated) {
    const went = /** @type {Change} */ ({ s: 'outdated', x: [outdated.excerpt, outdated.row ?? 0] });
    return status === 'outdated' ? [went] : [went, { s: status }];
  }
  if (status === 'open') return [];
  return status === 'addressed' ? [{ s: status }] : [{ s: status, on: revision, x: oldText(place, text) }];
}
