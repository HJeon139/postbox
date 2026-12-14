// An inline review as its journal’s lines (#2217; designs/architecture/review-threads.md, “The journal”): the index those
// lines make says of every thread what the item said, where it is now and where it was started.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesOf } from '../server/review-convert.mjs';
import { ReviewIndex } from '../server/review-index.mjs';
import { inlineReview } from '../server/review-person.mjs';
import { excerptOf, splitLines } from '../shared/review-diff.mjs';
import { madeReview, review, said, TEXT } from './review-made.mjs';
import { random } from './review-true-lines.mjs';

/** What the index of a review’s lines says of each thread, in the order they were started. @param {any} item @returns {Promise<any[]>} */
async function read(item) {
  const lines = await linesOf(inlineReview(item));
  const index = new ReviewIndex();
  for (const [at, line] of lines.entries()) index.add(line, { at, length: 1 });
  assert.equal(index.read, lines.length, 'every line counts');
  return [...index.threads.values()].map(({ key: _k, comments, ...t }) => ({
    ...t,
    at: /** @type {any} */ (lines[comments[0].at]).p,
    comments: comments.map(({ at }) => {
      const { a, x, e } = /** @type {any} */ (lines[at]);
      return { author: a, text: x, ...(e ? { edited: true } : {}) };
    }),
  }));
}

test('#2217 a thread started on an older revision keeps where it was there, and where it is now', async () => {
  const thread = { id: 'critic-1', status: 'open', line: 4, comments: [said('Why?'), said('Because.', '@author')] };
  const [t] = await read(review([thread], { past: [{ revision: 1, threads: [{ id: 'critic-1', line: 2 }] }] }));
  assert.deepEqual([t.started, t.at, t.on, t.place], [1, { line: 2 }, 3, { line: 4 }]);
  assert.deepEqual([t.by, t.status, t.comments], ['@critic', 'open', thread.comments]);
});

test('#2217 a thread whose text went says so in any status, and one only resolved doesn’t', async () => {
  const outdated = { revision: 2, excerpt: 'It was here.', row: 1 };
  const gone = ['outdated', 'resolved', 'open', 'addressed'].map((status) => ({ id: status, status, line: 3, outdated, comments: [said('x')] }));
  const all = await read(review([...gone, { id: 'done', status: 'resolved', line: 3, comments: [said('x')] }]));
  for (const t of all.slice(0, 4)) assert.deepEqual([t.status, t.gone, t.on, t.old], [t.id, true, 2, ['It was here.', 1]]);
  const { excerpt, row } = excerptOf(splitLines(TEXT), 3, 3);
  assert.deepEqual([all[4].status, all[4].gone, all[4].on, all[4].old], ['resolved', false, 3, [excerpt, row]]);
});

test('#2217 a comment on no line, on a part of an app, or corrected by the person is as it was', async () => {
  const region = { x: 1, y: 2, width: 3, height: 4 };
  const threads = [
    { id: 'whole', status: 'resolved', anchor: 'the whole app', comments: [said('a')] },
    { id: 'part', status: 'addressed', anchor: 'region 1', region, comments: [said('b', 'you'), { ...said('c', 'you'), edited: true }] },
    { id: 'none', status: 'open', comments: [said('d')] },
  ];
  const [whole, part, none] = await read(review(threads, {}, { format: 'app', content: undefined }));
  assert.deepEqual([whole.place, whole.old, whole.gone], [{ anchor: 'the whole app' }, ['the whole app', 0], false]);
  assert.deepEqual([part.place, part.status, part.comments], [{ anchor: 'region 1', region }, 'addressed', threads[1].comments]);
  assert.deepEqual([none.place, none.status], [{}, 'open']);
});

test('#2217 comments kept only in an old answer are threads, and a name from before the author rule is its agent’s', async () => {
  const answer = { action: 'submit', revision: 3, values: { verdict: 'comment', comments: [{ line: 4, text: 'Cut it.' }] } };
  const threads = [{ id: 'c1', status: 'open', line: 3, comments: [said('Mine.', 'You')] }];
  const all = await read(review(threads, { answered: true, answer }));
  assert.deepEqual(
    all.map((t) => [t.id, t.by, t.place, t.comments[0].text]),
    [
      ['c1', '@author', { line: 3 }, 'Mine.'],
      ['you-3-1', 'you', { line: 4 }, 'Cut it.'],
    ],
  );
});

test('#2217 random reviews of more threads than one line holds say the same from their lines', async () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = random(seed);
    const item = madeReview(r, seed === 1 ? 1000 : r(40));
    const filed = new Map(item.past.flatMap((/** @type {any} */ p) => p.threads.map((/** @type {any} */ t) => [t.id, [p.revision, t.line]])));
    const expected = item.block.threads.map((/** @type {any} */ t) => {
      const [started, line] = filed.get(t.id) ?? [3, t.line];
      return [t.id, t.status, t.line, Boolean(t.outdated), t.outdated?.revision ?? null, started, line, t.comments];
    });
    const now = (await read(item)).map((t) => [t.id, t.status, t.place.line, t.gone, t.gone ? t.on : null, t.started, t.at.line, t.comments]);
    assert.deepEqual(now, expected, `seed ${seed}`);
  }
});
