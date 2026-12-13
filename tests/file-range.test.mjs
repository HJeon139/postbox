// The one byte range a request asks for (#2219, server/file-range.mjs), of a file of 1,000 bytes, at most 100 an answer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rangeOf } from '../server/file-range.mjs';

const of = (/** @type {string | undefined} */ header) => rangeOf(header, 1000, 100);

test('#2219 a range gets the bytes it names, at most the most an answer gives, and never past the end', () => {
  assert.deepEqual(of('bytes=0-'), { from: 0, to: 99 });
  assert.deepEqual(of('bytes=0-1'), { from: 0, to: 1 });
  assert.deepEqual(of('bytes=500-900'), { from: 500, to: 599 });
  assert.deepEqual(of('bytes=950-'), { from: 950, to: 999 });
  assert.deepEqual(of('bytes=990-5000'), { from: 990, to: 999 });
  assert.deepEqual(of('bytes=999-999'), { from: 999, to: 999 });
});

test('#2219 a range from the end gets that many of the last bytes, or the file from its start when it has fewer', () => {
  assert.deepEqual(of('bytes=-10'), { from: 990, to: 999 });
  assert.deepEqual(of('bytes=-5000'), { from: 0, to: 99 });
  assert.deepEqual(of('bytes=-500'), { from: 500, to: 599 });
});

test('#2219 a range past the end gets none, however large its numbers', () => {
  for (const header of ['bytes=1000-', 'bytes=1000-1001', 'bytes=99999999999999999999-', 'bytes=-0']) assert.equal(of(header), 'none', header);
});

test('#2219 no range, two of them, or one that can’t be read is the whole file', () => {
  for (const header of [undefined, '', 'bytes=0-1,5-6', 'bytes=9-2', 'bytes=-', 'bytes=a-b', 'bytes=1.5-', 'items=0-1', 'nonsense', 'bytes= 0-1'])
    assert.equal(of(header), null, String(header));
});
