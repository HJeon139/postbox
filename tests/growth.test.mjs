// #2607: the growth check that replaces wall-clock limits in complexity tests tells linear work from quadratic work.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertLinear, growth, LINEAR } from './growth.mjs';

/** Work that reads each character once. @param {number} size */
const linear = (size) => {
  const text = 'a'.repeat(size);
  return () => {
    let sum = 0;
    for (let i = 0; i < text.length; i++) sum += text.charCodeAt(i);
    return sum;
  };
};

/** Work that reads the rest of the text from each character, as a backtracking pattern does. @param {number} size */
const quadratic = (size) => {
  const text = 'a'.repeat(size);
  return () => {
    let sum = 0;
    for (let i = 0; i < text.length; i++) for (let j = i; j < text.length; j++) sum += text.charCodeAt(j);
    return sum;
  };
};

test('#2607 linear work passes the growth check', async () => {
  await assertLinear('a linear read', linear, 200_000);
});

test('#2607 quadratic work fails it', async () => {
  // About 100 times here, and 58 on a busy CI runner (#2611): what the check needs is past LINEAR, on every measure.
  const { small, large, ratio } = await growth(quadratic, 1_000);
  assert.ok(ratio > LINEAR, `quadratic work grew ${ratio.toFixed(1)} times (${small.toFixed(2)} ms, then ${large.toFixed(2)} ms)`);
  await assert.rejects(assertLinear('a quadratic read', quadratic, 1_000), /a quadratic read: ten times the input took/);
});

test('#2607 linear work slowed in one measure is measured again, and passes', async () => {
  // The first measure’s three tries at the larger size take five times the work, as a machine busy elsewhere can make them.
  let slowed = 3;
  const once = (/** @type {number} */ size) => {
    if (size <= 200_000 || slowed === 0) return linear(size);
    slowed--;
    return linear(size * 5);
  };
  await assertLinear('a read slowed once', once, 200_000);
  assert.equal(slowed, 0, 'the slowed measure was taken');
});
