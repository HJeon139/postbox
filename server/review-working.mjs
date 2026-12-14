// A review as its rules read it, and what they did to it as journal lines (designs/architecture/review-move.md, “Rules
// and lines”). A rule takes the review’s item with the threads it may change and gives them back as they’d be, so it’s
// the same rule wherever the words are. It gets the open threads and those it names; what it asks of the others is rest.

import { wordsBytes } from '../shared/review-comments.mjs';
import { splitLines } from '../shared/review-diff.mjs';
import { regionAnchor, sameRegion } from '../shared/review-regions.mjs';
import { commentLines, placeOf } from './review-convert.mjs';
import { isOpen } from './review-index.mjs';
import { BATCH, oldText, reopen } from './review-moves.mjs';

/**
 * @typedef {import('./review-index.mjs').ReviewIndex} ReviewIndex
 * @typedef {import('./review-index.mjs').Thread} Thread
 * @typedef {import('./review-index.mjs').Change} Change
 * @typedef {import('./review-index.mjs').Line} Line
 * @typedef {import('./review-index.mjs').Run} Run
 */
/**
 * The review’s text now: its revision, and what each revision after one kept (ReviewStore).
 * @typedef {{ revision: number, content: string | undefined, keptSince: (after: number) => Promise<Run[][] | null> }} Now
 */
/**
 * What a rule may ask of a whole review: how much of its bounds it takes, whether an id is taken, and every thread on a
 * region of an app, whose names are numbered.
 * @typedef {{ tally: { threads: number, open: number, bytes: number }, has: (id: string) => boolean, regions: any[] }} Rest
 */

const sameAs = (/** @type {any} */ a, /** @type {any} */ b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A place off its text, whose region goes with the app it was on (review-place.mjs, placedIn): the catalog takes one only
 * on an app’s review. @param {any} place
 */
export const withoutRegion = ({ region: _r, ...place }) => place;

/**
 * A thread as an inline review has it, on the review’s text now: no revision moved a finished one, so it’s put where its
 * text is by now, or has lost it. @param {Thread} thread @param {any[]} comments @param {Now} now @returns {Promise<any>}
 */
export async function threadNow(thread, comments, now) {
  const { id, status, on, old, gone } = thread;
  const as = (/** @type {any} */ place, /** @type {boolean} */ lost) => ({
    id,
    status,
    ...(lost ? withoutRegion(place) : place),
    ...(lost && old ? { outdated: { revision: on, excerpt: old[0], row: old[1] } } : {}),
    comments,
  });
  if (gone || isOpen(status) || on === now.revision) return as(thread.place, gone);
  const { p, x } = reopen(thread, now.revision, now.content, await now.keptSince(on));
  return x === null ? as(p, false) : as(thread.place, true);
}

/**
 * The threads a rule works on: the open and addressed ones, and those it names, which come with their words. Another’s
 * comments say who started it and how many there are.
 * @param {ReviewIndex} index @param {string[]} names @param {Now} now
 * @param {(spans: import('./review-index.mjs').Span[]) => Promise<any[]>} words @returns {Promise<any[]>}
 */
export async function workingThreads(index, names, now, words) {
  const named = new Set(names.filter((id) => index.threads.has(id)));
  const threads = [...index.open.values(), ...[...named].flatMap((id) => (index.open.has(id) ? [] : [/** @type {Thread} */ (index.threads.get(id))]))];
  const read = threads.filter((t) => named.has(t.id));
  const said = await words(read.flatMap((t) => t.comments));
  const of = new Map(read.map((t) => [t.id, said.splice(0, t.comments.length)]));
  const unread = (/** @type {Thread} */ t) => Array(t.comments.length).fill(Object.freeze({ author: t.by, text: '' }));
  const out = [];
  for (const t of threads.sort((a, b) => a.n - b.n)) out.push(await threadNow(t, of.get(t.id) ?? unread(t), now));
  return out;
}

/** @param {ReviewIndex} index @param {boolean} isApp @returns {Rest} */
export const restOf = (index, isApp) => ({
  tally: { threads: index.threads.size, open: index.counts.get('open') ?? 0, bytes: index.words },
  has: (id) => index.threads.has(id),
  regions: isApp ? [...index.threads.values()].flatMap((t) => (t.place.region && !t.gone ? [t.place] : [])) : [],
});

/** The region a new comment on an app is on, by its name among them all. @param {any} c @param {Rest} rest @param {any[]} threads  as the rule has them by now */
export const regionIn = (c, rest, threads) => regionAnchor(c, [...rest.regions, ...threads]);

/** Whether a comment names a region another thread has, elsewhere on the app (#856). @param {any} c @param {Rest} rest */
export const regionTaken = (c, rest) => Boolean(c.region) && rest.regions.some((t) => t.anchor === c.anchor && !sameRegion(t.region, c.region));

/** The threads whose words a rule has, which are those it may have written in. @param {any[]} threads */
export const withWords = (threads) => threads.filter((t) => t.comments.every((/** @type {any} */ c) => c.text));

/** What a review takes of its bounds once a rule made these threads of those. @param {Rest} rest @param {any[]} before @param {any[]} after */
export function tallyAfter({ tally }, before, after) {
  const was = new Map(before.map((t) => [t.id, t]));
  const now = { ...tally };
  for (const t of after) {
    const b = was.get(t.id);
    if (b === t) continue;
    now.threads += b ? 0 : 1;
    now.open += Number(t.status === 'open') - Number(b?.status === 'open');
    now.bytes += wordsBytes(t.comments.slice(b?.comments.length ?? 0).map((/** @type {any} */ c) => c.text));
  }
  return now;
}

/**
 * What a rule did, as journal lines: each new comment, then what changed of each thread.
 * @param {any[]} before  as the rule got them @param {any[]} after @param {{ revision: number, content: string | undefined }} now  as the change leaves the review
 * @returns {Line[]}
 */
export function linesBetween(before, after, { revision, content }) {
  const was = new Map(before.map((t) => [t.id, t]));
  const text = splitLines(content);
  /** @type {Line[]} */
  const lines = [];
  /** @type {[string, Change][]} */
  const all = [];
  for (const t of after) {
    const b = was.get(t.id);
    if (b === t) continue;
    const started = b ? null : { p: placeOf(t), on: revision };
    lines.push(...commentLines(t, started, t.comments.slice(b?.comments.length ?? 0)));
    for (const change of changesOf(b ?? { ...t, status: 'open', outdated: undefined }, t, { revision, text })) all.push([t.id, change]);
  }
  for (let i = 0; i < all.length; i += BATCH) lines.push({ k: 's', r: revision, ch: all.slice(i, i + BATCH) });
  return lines;
}

/** @param {any} b  the thread as it was @param {any} t  as it is now @param {{ revision: number, text: string[] }} now @returns {Change[]} */
function changesOf(b, t, now) {
  if (isOpen(b.status)) return whileOpen(b, t, now);
  // A finished one stays where it was, whatever came of its text.
  if (t.status === b.status) return [];
  if (!isOpen(t.status)) return [{ s: t.status }];
  const place = placeOf(t);
  return t.outdated
    ? [{ s: t.status, p: place, on: t.outdated.revision, x: [t.outdated.excerpt, t.outdated.row ?? 0] }]
    : [{ s: t.status, p: place, on: now.revision, x: null }];
}

/** What changed of an open or addressed thread: its text went, and what it became then; or its place and its status. @param {any} b @param {any} t @param {{ revision: number, text: string[] }} now @returns {Change[]} */
function whileOpen(b, t, { revision, text }) {
  if (t.outdated && !b.outdated) {
    const went = /** @type {Change} */ ({ s: 'outdated', on: t.outdated.revision, x: [t.outdated.excerpt, t.outdated.row ?? 0] });
    return t.status === 'outdated' ? [went] : [went, { s: t.status }];
  }
  const place = placeOf(t);
  const finished = t.status === 'resolved' && !t.outdated;
  /** @type {Change} */
  const change = {
    ...(t.status === b.status ? {} : { s: t.status }),
    ...(sameAs(place, placeOf(b)) ? {} : { p: place, on: revision }),
    // Off its text, and put back on it by what the same change did.
    ...(b.outdated && !t.outdated ? { p: place, on: revision, x: null } : {}),
    ...(finished ? { on: revision, x: oldText(place, text) } : {}),
  };
  return Object.keys(change).length ? [change] : [];
}
