// What a review’s item says of its journal, for whoever can’t read that (designs/architecture/review-move.md, “The
// item”): how much of it counts, how many threads are in each state, whom they wait on, and the first page. And a
// thread as it goes out, with only some of its comments (shared/review-wire.mjs puts those in their places).

import { isOpen } from './review-index.mjs';
import { keysBelow } from './review-pages.mjs';
import { withoutRegion } from './review-working.mjs';

/**
 * @typedef {import('./review-index.mjs').ReviewIndex} ReviewIndex
 * @typedef {import('./review-index.mjs').Thread} Thread
 */

/** How many threads the first page has. */
export const FIRST = 20;

/** A comment as it goes out. @param {import('./review-index.mjs').CommentLine} line */
export const commentOf = ({ a, x, e, i }) => ({ author: a, text: x, ...(e ? { edited: true } : {}), ...(i ? { id: i } : {}) });

/**
 * A thread but for its comments: where it is now, or was while its text is gone; where it was started; and how many
 * comments it has. @param {Thread} t
 */
export const wireThread = ({ id, n, status, place, gone, old, on, started, at, comments, person }) => ({
  id,
  n,
  status,
  ...(person ? { person } : {}),
  ...(gone ? withoutRegion(place) : place),
  ...(gone && old ? { outdated: { revision: on, excerpt: old[0], row: old[1] } } : {}),
  started,
  at,
  count: comments.length,
});
/** With some of its comments, each with its number. @param {Thread} t @param {[number, any][]} said */
const withSome = (t, said) => ({ ...wireThread(t), said });

/**
 * The newest threads the draft shows, in the order they were started: of the open and addressed ones and those that
 * finished but were started on this revision, the FIRST that opened or finished last. Read from each list’s newest end
 * (KeyOrder), since it’s made at every change, so it costs the same however many the draft has.
 * @param {ReviewIndex} index @param {number} revision
 */
function firstOf(index, revision) {
  const shown = (/** @type {Thread} */ t) => t.status !== 'deleted';
  const lists = [index.open, index.finished.get(revision) ?? new Map()];
  const newest = lists.flatMap((list) => keysBelow(index, list, FIRST, undefined, shown).threads);
  return newest
    .sort((a, b) => b.key - a.key)
    .slice(0, FIRST)
    .sort((a, b) => a.n - b.n);
}

/** Of a thread’s comments, its first and its newest two. @param {Thread} t */
const shortOf = ({ comments }) => [...comments.entries()].filter(([i]) => i === 0 || i >= comments.length - 2);

/** Whom each starter’s threads wait on it for: how many are addressed, and the newest revision whose text one of them went from. @param {ReviewIndex} index */
function waitsOf({ addressed, outdated }) {
  const by = new Set([...addressed.keys(), ...[...outdated].filter(([, went]) => went.size).map(([who]) => who)]);
  return Object.fromEntries([...by].map((who) => [who, { addressed: addressed.get(who) ?? 0, outdated: Math.max(0, ...(outdated.get(who)?.keys() ?? [])) }]));
}

/**
 * @param {ReviewIndex} index @param {number} revision  the review’s now
 * @param {(spans: import('./review-index.mjs').Span[]) => Promise<any[]>} words
 */
export async function partOf(index, revision, words) {
  const first = firstOf(index, revision).map((t) => ({ t, short: shortOf(t) }));
  const said = await words(first.flatMap(({ short }) => short.map(([, span]) => span)));
  const n = (/** @type {import('./review-index.mjs').Status} */ status) => index.counts.get(status) ?? 0;
  const [resolved, outdated] = index.settled.get(revision) ?? [0, 0];
  return {
    size: index.size,
    lines: index.lines,
    lost: index.lost,
    counts: {
      comments: index.comments.length,
      open: n('open'),
      addressed: n('addressed'),
      resolved: n('resolved'),
      outdated: n('outdated'),
      draft: index.open.size + resolved + outdated,
    },
    finished: Object.fromEntries([...index.settled].filter(([, [r, o]]) => r || o)),
    // An app review’s next region is past this, though the page hasn’t every thread (#2217).
    regions: index.regions,
    waits: waitsOf(index),
    first: first.map(({ t, short }) =>
      withSome(
        t,
        short.map(([i]) => [i, said.shift()]),
      ),
    ),
  };
}

/**
 * What the item says of a journal that can’t be read, once a revision changes no text, as an app’s new code doesn’t: the
 * threads that had finished leave the draft. @param {any} review
 */
export const revisedPart = (review) => ({
  ...review,
  counts: { ...review.counts, draft: review.counts.open + review.counts.addressed },
  first: review.first.filter((/** @type {any} */ t) => isOpen(t.status)),
});

/**
 * The threads that lines just taken changed, each as it is now with its new comments: what the event that names them
 * carries, so a page that has the review whole still does. @param {ReviewIndex} index @param {import('./review-index.mjs').Line[]} lines
 */
export function touchedBy(index, lines) {
  /** @type {Map<string, any[]>} */
  const by = new Map();
  for (const line of lines) {
    if (line.k === 'c') by.set(line.t, [...(by.get(line.t) ?? []), commentOf(line)]);
    else if (line.k === 's') for (const [id] of line.ch) if (!by.has(id)) by.set(id, []);
  }
  return [...by].flatMap(([id, added]) => {
    const t = index.threads.get(id);
    return t
      ? [
          withSome(
            t,
            added.map((c, i) => [t.comments.length - added.length + i, c]),
          ),
        ]
      : [];
  });
}
