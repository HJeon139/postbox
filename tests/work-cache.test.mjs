import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forgetWork, hearWork, holdsWork, placeWorkPages, workCache } from '../app/js/work-cache.mjs';

const convId = 'th_room';
const id = 'wk_old';

test('a work patch heard before the historical entry arrives survives the load and is not duplicated', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  const heard = [];
  cache.requests.add(heard);
  assert.equal(hearWork(state, 'work.patch', { convId, id, patch: { state: 'ended' } }, 23), false);
  const answer = { convId, seq: 22, entries: [{ index: 0, entry: { id, state: 'running' } }] };
  placeWorkPages(state, convId, cache, heard, [structuredClone(answer)]);
  placeWorkPages(state, convId, cache, heard, [structuredClone(answer)]);
  assert.deepEqual(state.work[convId], [{ id, state: 'ended' }]);
});

test('backlog frames older than a fetched entry cannot overwrite it', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  placeWorkPages(state, convId, cache, [], [{ convId, seq: 25, entries: [{ index: 0, entry: { id, state: 'ended' } }] }]);
  assert.equal(hearWork(state, 'work.patch', { convId, id, patch: { state: 'running' } }, 24), false);
  assert.equal(hearWork(state, 'work.add', { convId, entry: { id, state: 'running' } }, 21), false);
  assert.deepEqual(state.work[convId], [{ id, state: 'ended' }]);
  assert.equal(hearWork(state, 'work.patch', { convId, id, patch: { restored: true } }, 26), true);
  assert.deepEqual(state.work[convId], [{ id, state: 'ended', restored: true }]);
});

test('a room’s old cache is no longer current after closing it or replacing the page state', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  assert.equal(holdsWork({ work: {} }, convId, cache), false);
  forgetWork(state, convId);
  workCache(state, convId);
  assert.equal(holdsWork(state, convId, cache), false);
});

test('a multi-page read publishes once and keeps each page’s later stream patches', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  let published = 0;
  let entries;
  Object.defineProperty(state.work, convId, {
    set(value) {
      published++;
      entries = value;
    },
  });
  const patches = [
    { id: 'latest', seq: 23, patch: { state: 'ended' } },
    { id, seq: 23, patch: { state: 'obsolete' } },
  ];
  const pages = [
    { seq: 22, entries: [{ index: 1, entry: { id: 'latest', state: 'running' } }] },
    { seq: 24, entries: [{ index: 0, entry: { id, state: 'done' } }] },
  ];
  placeWorkPages(state, convId, cache, patches, pages);
  assert.equal(published, 1);
  assert.deepEqual(entries, [
    { id, state: 'done' },
    { id: 'latest', state: 'ended' },
  ]);
});
