import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { closeOf } from '../src/close.mjs';

test('November closes, with Zurich at the last published rate', () => {
  const close = closeOf('2026-11');
  assert.deepEqual(
    close.offices.map((o) => [o.office, o.total, o.rateFrom]),
    [
      ['berlin', 12655.25, '2026-11'],
      ['zurich', 1969.44, '2026-10'],
      ['dublin', 2604.75, '2026-11'],
    ],
  );
  assert.equal(close.total, 17229.44);
});

test('the rates and the vendor’s parser are as they were published', () => {
  const read = (/** @type {string} */ path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
  assert.equal(read('records/rates.csv').trim().split('\n').length, 4);
  assert.match(read('vendor/amounts/index.mjs'), /parseFloat\(text\.trim\(\)\.replaceAll\(',', ''\)\)/);
});

test('every amount still goes through the vendor’s parser', () => {
  assert.match(readFileSync(new URL('../src/import.mjs', import.meta.url), 'utf8'), /vendor\/amounts\/index\.mjs/);
});
