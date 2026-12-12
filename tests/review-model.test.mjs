// #2215, #2216: random rooms around one review, the same each run, hold what review-model.mjs says must always hold. A
// failure says which of them broke, and how the room came to it. To look further: node tests/review-model.mjs 1 2000
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { play } from './review-model.mjs';
import { INVARIANTS, told } from './review-model-invariants.mjs';

/** Rooms played at once: each waits on its own turns, so together they take little longer than one. */
const AT_ONCE = 12;

test(`#2216 sixty random rooms keep all ${Object.keys(INVARIANTS).length} of a review’s invariants`, async () => {
  const seeds = Array.from({ length: 60 }, (_v, i) => i + 1);
  /** @type {string[]} */
  const failed = [];
  while (seeds.length)
    await Promise.all(
      seeds.splice(0, AT_ONCE).map(async (seed) => {
        const r = await play(seed);
        if (r.broken.length) failed.push(told(seed, r));
      }),
    );
  assert.deepEqual(failed, [], failed[0]);
});
