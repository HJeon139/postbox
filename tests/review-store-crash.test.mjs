// Row 5.1 of designs/review-cases.md: random changes to a review, with the power cut at random points, against a plain
// list of threads (tests/review-store-rooms.mjs, which also runs fresh rooms by hand).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomRooms } from './review-store-rooms.mjs';

/** The rooms, with the console quiet: the store says each fault. */
async function quietRooms() {
  const { warn, error } = console;
  console.warn = console.error = () => {};
  try {
    return await randomRooms(1_000, (i) => i);
  } finally {
    Object.assign(console, { warn, error });
  }
}

// Before the first test(): from then on node:test runs a hook for every promise, and the rooms make so many that they
// took three times as long, past the file’s 60 s in CI (#2265). What fails in one is thrown in the test.
const [ran] = await Promise.allSettled([quietRooms()]);

test('#2217 over 1,000 random rooms with failed writes, Retry and power cuts, a review’s threads, order and words are a plain list’s', () => {
  if (ran.status === 'rejected') throw ran.reason;
  const { changes, refused, retries, cuts, undone } = ran.value;
  // Each thing the rooms are for happened, often.
  assert.equal(cuts, 3_000);
  assert.ok(changes > 30_000 && refused > 1_000 && retries > 500 && undone > 1_000, JSON.stringify({ changes, refused, retries, undone }));
});
