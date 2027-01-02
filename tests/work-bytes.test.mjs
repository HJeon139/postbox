import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatBytes } from '../shared/work.mjs';

test('formatBytes says a size in bytes, KB, MB, GB or TB, whichever keeps it short', () => {
  assert.deepEqual([1, 120, 1200, 3_400_000, 1_234_000_000, 48_000_000_000, 2_500_000_000_000].map(formatBytes), [
    '1 byte',
    '120 bytes',
    '1.2 KB',
    '3.4 MB',
    '1.2 GB',
    '48.0 GB',
    '2.5 TB',
  ]);
});
