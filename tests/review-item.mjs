// A review’s item with its threads in it, whatever its shape: what a test reads to say how a review stands. One whose
// threads are in its journal is read from there, in one go, as an inline review would have them; its threads by
// revision too (past). What the product reads, and how, has tests of its own (tests/review-move*.test.mjs).

import { readFileSync } from 'node:fs';
import { reviewFolder } from '../server/review-folders.mjs';
import { isOpen, ReviewIndex } from '../server/review-index.mjs';
import { allKept } from '../server/review-kept-runs.mjs';
import { reopen } from '../server/review-moves.mjs';
import { commentOf } from '../server/review-part.mjs';

/** Off its text, a region is gone too, with the app it was on. @param {any} place @param {boolean} gone */
const placed = ({ region, ...place }, gone) => ({ ...place, ...(region && !gone ? { region } : {}) });
const LINES = ['line', 'col', 'endLine', 'endCol'];

/** @param {any} reviews  the Runtime’s ReviewStore @param {string} where @param {any} it */
function journalOf(reviews, where, it) {
  const bytes = reviews.memory
    ? reviews.memory.files.get(`${where}/${it.id}`)
    : readFileSync(/** @type {string} */ (reviewFolder(reviews.store, where, `${it.id}.jsonl`)));
  const index = new ReviewIndex();
  /** @type {Map<string, any[]>} */
  const comments = new Map();
  /** @type {Map<number, any>} */
  const kept = new Map();
  for (const row of bytes.subarray(0, it.review.size).toString().split('\n').filter(Boolean)) {
    const line = JSON.parse(row);
    index.add(line, { at: 0, length: 0 });
    if (line.k === 'c') comments.set(line.t, [...(comments.get(line.t) ?? []), commentOf(line)]);
    if (line.k === 'r') kept.set(line.r, line.kept);
  }
  return { index, comments, kept };
}

/**
 * @param {{ apps: { reviews: any } }} rt @param {string} where  the thread it’s in @param {any} it  its item, or none
 */
export function reviewItem(rt, where, it) {
  if (!it?.review) return it;
  const { index, comments, kept } = journalOf(rt.apps.reviews, where, it);
  const revision = it.revision ?? 1;
  const threads = [...index.threads.values()].map((t) => {
    const runs = [];
    for (let r = t.on + 1; r <= revision; r++) runs.push(kept.get(r));
    const moved = !t.gone && !isOpen(t.status) && t.on < revision ? reopen(t, revision, it.block.content, allKept(runs, it.review.lost)) : null;
    const gone = t.gone || (moved !== null && moved.x !== null);
    const outdated = gone && t.old ? { outdated: { revision: t.on, excerpt: t.old[0], row: t.old[1] } } : {};
    return { id: t.id, status: t.status, ...placed(moved && !gone ? moved.p : t.place, gone), ...outdated, comments: comments.get(t.id) };
  });
  const started = (/** @type {number} */ r) =>
    [...index.threads.values()]
      .filter((t) => t.started === r)
      .map((t) => ({ id: t.id, ...Object.fromEntries(LINES.filter((k) => t.at[k] !== undefined).map((k) => [k, t.at[k]])) }));
  return {
    ...it,
    block: { ...it.block, threads },
    ...(it.past ? { past: it.past.map((/** @type {any} */ p) => ({ ...p, threads: started(p.revision) })) } : {}),
  };
}

/**
 * The block with this id in a conversation, its newest item, as reviewItem reads it.
 * @param {any} rt @param {string} where @param {string} blockId @param {any[]} [items]  those published, unless others are given
 */
export const reviewIn = (rt, where, blockId, items = rt.store.items(where)) =>
  reviewItem(
    rt,
    where,
    items.findLast((/** @type {any} */ i) => i.kind === 'block' && i.block?.id === blockId),
  );
