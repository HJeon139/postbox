import assert from 'node:assert/strict';
import { test } from 'node:test';
import { caseTime, readCases } from '../import.mjs';

test('every ticket has an ID and a customer', () => {
  for (const c of readCases()) assert.ok(c.id && c.customer_id);
});

test('a time with a zone is read in that zone', () => {
  assert.equal(caseTime('2026-12-01T09:00+01:00').toISOString(), '2026-12-01T08:00:00.000Z');
});

test('a time with no zone is Berlin’s, in winter', () => {
  assert.equal(caseTime('2026-12-01T09:00').toISOString(), '2026-12-01T08:00:00.000Z');
});

test('a time with no zone is Berlin’s, in summer', () => {
  assert.equal(caseTime('2026-07-01T09:00').toISOString(), '2026-07-01T07:00:00.000Z');
});

test('a time with no zone is Berlin’s, on the night the clocks go back', () => {
  assert.equal(caseTime('2026-10-25T12:00').toISOString(), '2026-10-25T11:00:00.000Z');
});

test('a time that isn’t one is refused', () => {
  assert.throws(() => caseTime('yesterday'), /yesterday/);
});
