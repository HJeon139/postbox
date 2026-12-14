import assert from 'node:assert/strict';
import { test } from 'node:test';
import { browserOf, countVisits } from '../src/tracker.mjs';

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Mobile/15E148 Safari/604.1';
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/148.0.0.0 Safari/537.36';

test('Chrome is Chrome', () => {
  assert.equal(browserOf(CHROME), 'Chrome');
});

test('Safari on a Mac is Safari', () => {
  assert.equal(browserOf(MAC), 'Safari');
});

test('Safari on an iPhone is Safari', () => {
  assert.equal(browserOf(IPHONE), 'Safari');
});

test('every visit is counted once', () => {
  assert.deepEqual(countVisits([MAC, IPHONE, CHROME]), { Safari: 2, Chrome: 1 });
});
