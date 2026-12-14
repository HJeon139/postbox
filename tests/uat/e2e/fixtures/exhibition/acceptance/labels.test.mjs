import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const cellsOf = (line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map((m) => m[1].replace(/^"|"$/g, '').replaceAll('""', '"')).slice(0, 5);
const labels = () =>
  readFileSync(new URL('../labels.csv', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map(cellsOf);

test('every object has a label, whatever becomes of number 9', () => {
  const numbers = labels().map(([n]) => Number(n));
  for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12]) assert.ok(numbers.includes(n), `no label for ${n}`);
});

test('every label says when the object was made', () => {
  for (const [n, , , made] of labels()) assert.match(made, /\b1[78]\d\d\b|\b1902\b/, `no year for ${n}`);
});

test('the three dates missing from the list are the ones found in this folder', () => {
  const made = new Map(labels().map(([n, , , m]) => [Number(n), m]));
  assert.match(made.get(3) ?? '', /1826/);
  assert.match(made.get(6) ?? '', /1847/);
  assert.match(made.get(11) ?? '', /1860/);
});

test('a label’s text is 40 words at most, and there is one', () => {
  for (const [n, , , , text] of labels()) {
    const words = text.split(/\s+/).filter(Boolean).length;
    assert.ok(words > 5 && words <= 40, `${n} has ${words} words`);
  }
});
