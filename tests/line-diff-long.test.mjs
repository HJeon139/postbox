// #2213: the line diff over long texts, whose whole budget is bounded: what it keeps, in which order, and how long it takes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffLines } from '../shared/line-diff.mjs';
import { keptLines } from '../shared/review-follow.mjs';
import { random } from './review-true-lines.mjs';

test('#2213 the whole diff has one budget: a long text of many changed stretches is placed in well under a second', () => {
  // 40 stretches of 1,900 alike lines, each changed at both ends, so each alone is within the budget and all are not.
  const was = Array.from({ length: 76_000 }, (_v, i) => (i % 1_900 ? ['}', 'a'][i % 2] : `own ${i}`));
  const now = was.map((t, i) => (i % 1_900 === 5 || i % 1_900 === 1_890 ? 'changed' : t));
  const t0 = performance.now();
  const kept = keptLines(was, now);
  const ms = performance.now() - t0;
  assert.ok(ms < 1_000, `${Math.round(ms)} ms`);
  assert.ok(kept.size > 75_000, `${kept.size} of 76,000 lines kept`);
});

test('#2213 a long text of alike lines only is diffed by its edits: every row is in order, and few edits lose few lines', () => {
  for (let seed = 0; seed < 25; seed++) {
    const r = random(9_000 + seed);
    const was = Array.from({ length: 2_500 + r(2_000) }, () => ['}', '', 'a'][r(3)]);
    const now = [...was];
    let touched = 0;
    for (let k = 1 + r(12); k > 0; k--) {
      const [drop, add] = [r(4), r(4)];
      now.splice(r(now.length + 1), drop, ...Array.from({ length: add }, () => ['}', '', 'a', 'new'][r(4)]));
      touched += drop;
    }
    const rows = diffLines(was, now);
    const of = (/** @type {'o' | 'n'} */ side) => rows.filter((x) => x[side] !== undefined);
    assert.deepEqual(
      of('o').map((x) => x.o),
      was.map((_t, i) => i + 1),
      `seed ${seed}: each old line once, in order`,
    );
    assert.deepEqual(
      of('n').map((x) => [x.n, x.t]),
      now.map((t, i) => [i + 1, t]),
      `seed ${seed}: each new line once, in order`,
    );
    const same = rows.filter((x) => x.kind === 'same');
    assert.ok(
      same.every((x) => was[/** @type {number} */ (x.o) - 1] === x.t),
      `seed ${seed}`,
    );
    assert.ok(same.length >= was.length - touched, `seed ${seed}: ${same.length} of ${was.length} kept, ${touched} taken out`);
  }
});

test('#2213 two long texts with nothing to anchor them and too many edits are drawn as replaced, in well under a second', () => {
  const r = random(7);
  const text = () => Array.from({ length: 60_000 }, () => ['}', '', 'a', 'b'][r(4)]);
  const t0 = performance.now();
  const rows = diffLines(text(), text());
  const ms = performance.now() - t0;
  assert.ok(ms < 1_000, `${Math.round(ms)} ms`);
  assert.ok(rows.length > 60_000);
});

test('#2213 a small change after stretches that spent both budgets is still diffed', () => {
  // 2,000 lines by 2,000, changed at both ends: every cell there is.
  const square = (/** @type {string} */ end) => [`${end}1`, ...Array.from({ length: 1_998 }, (_v, i) => ['p', 'q'][i % 2]), `${end}2`, 'First.'];
  const r = random(11);
  const big = () => Array.from({ length: 60_000 }, () => ['}', '', 'a', 'b'][r(4)]);
  const was = [...square('old'), ...big(), 'Own line.', 'a', 'a', '}', '}'];
  const kept = keptLines(was, [...square('new'), ...big(), 'Own line.', '}', 'a', 'a', '}']);
  const own = was.indexOf('Own line.') + 1;
  assert.ok(kept.has(own), 'the line of its own anchors it');
  assert.equal([1, 2, 3, 4].map((k) => own + k).filter((n) => kept.has(n)).length, 3, 'and three of the four after it are kept');
});
