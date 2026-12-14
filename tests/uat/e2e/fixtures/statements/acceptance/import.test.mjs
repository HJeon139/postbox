import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linesOf } from '../src/import.mjs';

const amounts = (/** @type {string} */ office) => linesOf(office, '2026-11').map((l) => l.amount);

test('Berlin’s amounts have a point for thousands and a comma for cents', () => {
  assert.deepEqual(amounts('berlin'), [1234.5, -980, 12400.75]);
});

test('Zurich’s amounts have an apostrophe for thousands', () => {
  assert.deepEqual(amounts('zurich'), [2150.4, -310.15]);
});

test('money paid out in parentheses is negative', () => {
  assert.deepEqual(amounts('dublin'), [3020, -415.25]);
});
