// The certificate reader on bytes that aren’t a certificate (server/update/certificate-fields.mjs). What it reads from
// real and made certificates is in tests/update-release.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { certificateFields } from '../server/update/certificate-fields.mjs';

const read = (/** @type {string} */ hex) => certificateFields(Buffer.from(hex, 'hex'));

test('a length past the end of the certificate throws', () => {
  assert.throws(() => read('3005300302'), /cut short/);
  assert.throws(() => read('3082ffff00'), /cut short/);
});

test('a length DER doesn’t have throws', () => {
  for (const hex of ['30800000', '30850000000000']) assert.throws(() => read(hex), /isn’t DER/);
});

test('a certificate with no extensions has no fields', () => {
  assert.deepEqual(read('30053003020101'), new Map());
});
