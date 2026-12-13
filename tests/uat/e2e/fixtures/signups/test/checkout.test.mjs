import assert from 'node:assert/strict';
import { test } from 'node:test';
import { requiredFields } from '../src/checkout.mjs';

test('everyone gives an email, a password, a name and a card', () => {
  for (const field of ['email', 'password', 'name', 'card']) assert.ok(requiredFields({ country: 'US', kind: 'individual' }).includes(field));
});

test('a company in the EU gives its VAT number', () => {
  assert.ok(requiredFields({ country: 'DE', kind: 'company' }).includes('vatNumber'));
});
