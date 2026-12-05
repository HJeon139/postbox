// The window’s heights for a list that takes items at its start (#2101, app/js/window-heights-ends.mjs): a range
// loaded above the one the page holds. Each span must be what a plain array of the same heights gives.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHeights } from '../app/js/window-heights-ends.mjs';

/** A small seeded generator, so a failure repeats. @param {number} seed */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

test('items that come in ahead shift every place, and each span is what a plain list of the same heights gives', () => {
  const rnd = random(2101);
  const kinds = ['user', 'agent', 'sys'];
  const seeds = { user: 40, agent: 90, sys: 20 };
  const h = createHeights(seeds);
  /** The same list, plainly: each item’s kind and its measured height, or null. @type {{ k: string, px: number | null }[]} */
  let plain = [];
  const pick = () => kinds[Math.floor(rnd() * kinds.length)];
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 40; i++) {
      const k = pick();
      h.push(k);
      plain.push({ k, px: null });
    }
    const ahead = Array.from({ length: 30 }, pick);
    h.unshift(ahead);
    plain = [...ahead.map((k) => ({ k, px: null })), ...plain];
    for (let n = 0; n < 25; n++) {
      const i = Math.floor(rnd() * plain.length);
      const px = 10 + Math.floor(rnd() * 200);
      h.measure(i, px);
      plain[i].px = px;
    }
  }
  assert.equal(h.length, plain.length);
  const want = (/** @type {number} */ from, /** @type {number} */ to) => plain.slice(from, to).reduce((sum, it) => sum + (it.px ?? h.estimate(it.k)), 0);
  for (let n = 0; n < 200; n++) {
    const from = Math.floor(rnd() * plain.length);
    const to = from + Math.floor(rnd() * (plain.length - from + 1));
    assert.equal(h.span(from, to), want(from, to), `items [${from}, ${to})`);
  }
  assert.equal(h.span(0, plain.length), want(0, plain.length));
});

test('a kind has one estimate, whichever end its measurements are at', () => {
  const h = createHeights({ agent: 90 });
  h.push('agent');
  h.push('agent');
  h.unshift(['agent', 'agent', 'agent']);
  h.measure(0, 300); // one that came in ahead
  assert.equal(h.estimate('agent'), 300);
  assert.equal(h.span(3, 5), 600, 'the unmeasured ones at the other end stand at it');
  h.measure(4, 100);
  h.measure(3, 100);
  assert.equal(h.estimate('agent'), 100, 'the median of all three');
  assert.equal(h.span(1, 3), 200, 'and the unmeasured ones ahead follow');
});

test('items coming in ahead touch no entry of the items already there', () => {
  const h = createHeights({ agent: 90 });
  for (let i = 0; i < 5000; i++) h.push('agent');
  const before = h.back.updates;
  const tree = h.back.measured.tree.length;
  h.unshift(Array.from({ length: 200 }, () => 'agent'));
  assert.equal(h.back.updates, before, 'no update to what was there');
  assert.equal(h.back.measured.tree.length, tree, 'and nothing built again');
  assert.equal(h.length, 5200);
});

test('a stub takes a moved item’s place at either end, and a width change forgets both', () => {
  const h = createHeights({ block: 200, sys: 20, agent: 90 });
  h.push('block');
  h.unshift(['block', 'agent']);
  h.measure(0, 180);
  h.retype(0, 'sys');
  h.retype(2, 'sys');
  assert.equal(h.span(0, 3), 20 + 90 + 20);
  h.measure(1, 64);
  h.forget();
  assert.equal(h.span(1, 2), 64, 'the kind’s estimate stays');
});

test('a width change forgets what was measured at both ends', () => {
  const h = createHeights({ agent: 90 });
  h.push('agent');
  h.push('agent');
  h.unshift(['agent', 'agent']);
  // Two ahead and two after, each measured apart from the kind’s estimate.
  h.measure(0, 100);
  h.measure(1, 300);
  h.measure(2, 500);
  h.measure(3, 700);
  h.forget();
  const est = h.estimate('agent');
  assert.equal(h.span(0, 1), est, 'an item that came in ahead stands at the estimate again');
  assert.equal(h.span(1, 2), est);
  assert.equal(h.span(2, 3), est, 'and so does one from the end');
  assert.equal(h.span(0, 4), 4 * est);
});
