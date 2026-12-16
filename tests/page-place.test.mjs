import assert from 'node:assert/strict';
import test from 'node:test';

const saved = new Map();
globalThis.sessionStorage = {
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, value),
  removeItem: (key) => saved.delete(key),
};
globalThis.document = { activeElement: null };
const { keepPlaces, placed, placedAt, placing, readingAt } = await import('../app/js/page-place.mjs');

test('a following transcript with no anchor can be saved and read', () => {
  placed('kept', false, { anchor: null, unseen: 0 });
  assert.equal(placedAt('kept'), null);
  placing('open', false, () => ({ anchor: null, unseen: 0 }));
  assert.equal(readingAt('open'), null);
  keepPlaces();
  assert.deepEqual(JSON.parse(saved.get('pb-place')).places, []);
});
