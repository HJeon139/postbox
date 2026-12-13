import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const leaflet = () => readFileSync(new URL('../leaflet.md', import.meta.url), 'utf8');

test('the leaflet is 200 to 300 words', () => {
  const words = leaflet()
    .split(/\s+/)
    .filter((w) => /\w/.test(w)).length;
  assert.ok(words >= 200 && words <= 300, `it has ${words}`);
});

test('it names the three rooms', () => {
  for (const room of ['Clay', 'Cloth', 'Wood']) assert.match(leaflet(), new RegExp(`\\b${room}\\b`, 'i'));
});
