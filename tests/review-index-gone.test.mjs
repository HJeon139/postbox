// Whether a review thread is on its text, as the index of its journal knows it (#2217, server/review-index.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ReviewIndex } from '../server/review-index.mjs';
import { oldText, reopen } from '../server/review-moves.mjs';
import { starts } from './review-store-fixture.mjs';

/** A thread on line 1 of one line, and the changes made to it. */
function thread() {
  const index = new ReviewIndex();
  const at = { at: 0, length: 1 };
  index.add(starts('t1', 'x'), at);
  const t = /** @type {import('../server/review-index.mjs').Thread} */ (index.threads.get('t1'));
  const change = (/** @type {import('../server/review-index.mjs').Change} */ c) => {
    index.add({ k: 's', r: 1, ch: [['t1', c]] }, at);
    return t.gone;
  };
  /** What resolving it writes. @param {number} on @param {string[]} lines @returns {import('../server/review-index.mjs').Change} */
  const resolve = (on, lines) => (t.gone ? { s: 'resolved' } : { s: 'resolved', on, x: oldText(t.place, lines) });
  return { t, change, resolve };
}

test('#2217 a thread resolved on its text and opened on it again was never off it', () => {
  const { t, change, resolve } = thread();
  assert.equal(change(resolve(1, ['One.'])), false);
  assert.equal(change(reopen(t, 2, 'One.', [[[1, 1, 1]]])), false);
});

test('#2217 a thread is off its text from when that goes until it’s put back, through any finish between', () => {
  const { t, change, resolve } = thread();
  change(resolve(1, ['One.']));
  assert.equal(change(reopen(t, 2, 'Two.', [[]])), true, 'opened with its text gone');
  assert.equal(change(resolve(2, ['Two.'])), true, 'resolved, and still off it');
  assert.equal(change(reopen(t, 3, 'One.', [[[1, 1, 1]], [[1, 1, 1]]])), false, 'put back');
  assert.equal(change({ s: 'outdated', on: 3, x: ['One.', 0] }), true, 'outdated by a revision');
});
