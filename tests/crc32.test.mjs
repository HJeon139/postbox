import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as zlib from 'node:zlib';
import { crc32 } from '../server/crc32.mjs';

test('#2217 a CRC-32 is the published one, whole or in two parts', () => {
  const bytes = Buffer.from('123456789');
  assert.equal(crc32(bytes), 0xcbf43926); // the check value every list of CRCs gives for it
  assert.equal(crc32(bytes.subarray(4), crc32(bytes.subarray(0, 4))), 0xcbf43926);
  assert.equal(crc32(Buffer.alloc(0)), 0);
  if (!zlib.crc32) return; // before Node 22.2
  const all = Buffer.from(Array.from({ length: 1_000 }, (_v, i) => (i * 7) % 256));
  assert.equal(crc32(all, 99), zlib.crc32(all, 99));
});
