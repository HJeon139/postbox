import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scriptSyntaxErrors } from '../server/sandbox.mjs';
import { assertLinear } from './growth.mjs';

for (const [name, unit] of [
  ['unclosed script elements', '<script>'],
  ['unclosed script start tags', '<script '],
])
  test(`#328 scans 600,000 characters of ${name} in linear time`, async () => {
    assert.deepEqual(scriptSyntaxErrors(unit.repeat(75_000)), []);
    const scan = (/** @type {number} */ n) => {
      const source = unit.repeat(n);
      return () => scriptSyntaxErrors(source);
    };
    await assertLinear(name, scan, 7_500);
  });
