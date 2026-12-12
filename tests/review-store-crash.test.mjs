// Row 5.1 of designs/review-cases.md: random changes to a review, with the power cut at random points, against a plain
// list of threads (tests/review-store-rooms.mjs, which also runs fresh rooms by hand).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomRooms } from './review-store-rooms.mjs';

test('#2217 over 1,000 random rooms with failed writes, Retry and power cuts, a review’s threads, order and words are a plain list’s', async (t) => {
  for (const say of /** @type {const} */ (['warn', 'error'])) t.mock.method(console, say, () => {}); // the store says each fault
  const { changes, refused, retries, cuts, undone } = await randomRooms(1_000, (i) => i);
  // Each thing the rooms are for happened, often.
  assert.equal(cuts, 3_000);
  assert.ok(changes > 30_000 && refused > 1_000 && retries > 500 && undone > 1_000, JSON.stringify({ changes, refused, retries, undone }));
});
