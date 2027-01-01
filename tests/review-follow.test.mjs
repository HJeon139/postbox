// #2213, decision 9 as the owner ruled on 11 December 2026: a sent line comment follows its line only where the diff
// keeps it, the diff the page draws (diffLines), or where it moved inside a block with a line found once in each text.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffLines } from '../shared/line-diff.mjs';
import { followLines, keptLines } from '../shared/review-follow.mjs';
import { assertLinear } from './growth.mjs';

const filler = (n, tag = 'f') => Array.from({ length: n }, (_v, i) => `${tag}${i + 1}`);

/** Where the page's diff puts each old line it keeps, 1-based. @param {string[]} was @param {string[]} now */
const pageKeeps = (was, now) => new Map(diffLines(was, now).flatMap((r) => (r.kind === 'same' ? [[r.o, r.n]] : [])));

test('#2213 lines follow as the page’s diff keeps them: function y moved above function x', () => {
  const was = ['x {', '}', ...filler(30), 'y {', '  z', '}'];
  const now = [...filler(30), 'y {', '  z', '}', 'x {', '}'];
  const kept = keptLines(was, now);
  const page = pageKeeps(was, now);
  assert.equal(kept.get(35), page.get(35), 'y’s brace goes where the page’s diff puts it');
  assert.equal(kept.get(35), 33);
  assert.equal(kept.get(1), 34, 'and x, moved as a block with a line found once, follows it');
  assert.equal(kept.get(2), 35);
});

test('#2213 function a deleted and c added: b’s brace stays where the page’s diff keeps it', () => {
  const was = ['function a() {', '  return 1;', '}', '', 'function b() {', '  return 2;', '}', ''];
  const now = ['function b() {', '  return 2;', '}', '', 'function c() {', '  return 3;', '}', ''];
  const kept = keptLines(was, now);
  assert.equal(kept.get(7), pageKeeps(was, now).get(7));
  assert.equal(kept.get(7), 3, 'b’s brace stays b’s');
  assert.equal(kept.has(3), false, 'and a’s goes outdated');
});

test('#2213 a moved run follows only with a line found once in each text: braces and blank lines alone never move', () => {
  const was = ['A one.', '}', '}', ...filler(30), 'B one.'];
  const now = ['A one, changed.', ...filler(30), 'B one.', '}', '}'];
  const kept = keptLines(was, now);
  assert.equal(kept.has(2), false, 'two braces moved together don’t follow');
  assert.equal(kept.has(3), false);
});

test('#2213 a text of many blank lines places its comments in linear time', async () => {
  const place = (/** @type {number} */ n) => {
    const was = [...Array.from({ length: n }, () => ''), 'end'];
    const now = ['start', ...Array.from({ length: n }, () => '')];
    return () => keptLines(was, now);
  };
  await assertLinear('blank lines with a line added and one taken out', place, 5_000);
});

test('#2213 one line moved alone, though found once, is no block: its comment goes outdated', () => {
  const was = ['Kept one.', 'Moved line.', ...filler(30)];
  const now = ['Kept one.', ...filler(30), 'Moved line.'];
  assert.equal(keptLines(was, now).has(2), false);
});

test('#2213 past the diff’s budget, the lines found once in each text pair, and nothing else', () => {
  const was = [...filler(2100), '}', 'tail'];
  const now = ['new', ...filler(2100), '}', 'tail'];
  const kept = keptLines(was, now);
  assert.equal(kept.get(1), 2, 'a line found once follows');
  assert.equal(kept.get(2102), 2103);
  const twice = ['}', ...filler(2100), '}'];
  const kept2 = keptLines(twice, ['x', ...twice.slice(1)]);
  assert.equal(kept2.has(1), false, 'a brace found twice never follows by its text');
});

test('#2213 a moved block grows back from its unique line, and never onto a line the diff kept', () => {
  const was = ['}', 'u8', '  return null;', 'u8', 'u8', 'x', '  return null;', '{', 'u0', '{', '{'];
  const now = ['}', 'u8', '  return null;', 'u8', '  return null;', '{', 'u0', '{', 'u8', 'x', '{'];
  const kept = keptLines(was, now);
  assert.equal(kept.get(5), 9, 'grown back from x');
  assert.equal(kept.get(6), 10);
  const was2 = ['  return null;', 'u0', 'x', '', 'u0', '', '}'];
  const now2 = ['u0', 'x', '', '  return null;', 'u0', '', '}'];
  const lines = [...keptLines(was2, now2).values()];
  assert.equal(new Set(lines).size, lines.length, 'no two old lines on one new line');
});

test('#2213 a block follows only around a line found once before too: one there twice before and once now doesn’t mark it', () => {
  const was = [...filler(30), 'twice', '}', 'Between.', 'twice', '}'];
  const kept = keptLines(was, ['twice', '}', ...filler(30)]);
  assert.deepEqual([kept.has(31), kept.has(32)], [false, false]);
});

test('#2213 a text of one line repeated, past the diff’s budget, keeps every line around two added', () => {
  const was = Array.from({ length: 6_200 }, () => '}');
  const now = [...was.slice(0, 3_000), 'New.', ...was.slice(3_000, 3_100), 'Newer.', ...was.slice(3_100)];
  assert.equal(keptLines(was, now).size, 6_200);
});

test('#2213 a repeated quote on a changed line is looked for from where that line went, not its old number', () => {
  const was = ['x budget', ...filler(30), 'a budget b'];
  const now = [...filler(25, 'new'), 'x budget', ...filler(30), 'a budget c'];
  const [c] = followLines([{ line: 32, col: 3, endLine: 32, endCol: 8, quote: 'budget' }], was.join('\n'), now.join('\n'));
  assert.equal(c.line, 57);
});

test('#2213 a quote over lines a revision parts doesn’t stay on the first of them', () => {
  const [c] = followLines([{ line: 1, col: 1, endLine: 2, endCol: 4, quote: 'One.\nTwo.' }], 'One.\nTwo.', 'One.\nBetween.\nTwo.');
  assert.deepEqual([c.moved, c.gone, c.quote], [true, 'One.\nTwo.', undefined]);
});
