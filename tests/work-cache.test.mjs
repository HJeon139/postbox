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

test('a suffix or updated entry preserves the published array and entry identities', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  const row = (index, entryId, extra = {}) => ({ index, entry: { id: entryId, ...extra } });
  placeWorkPages(state, convId, cache, [], [{ seq: 1, entries: [row(1, 'first')] }]);
  const list = state.work[convId];
  const first = list[0];
  placeWorkPages(state, convId, cache, [], [{ seq: 2, entries: [row(1, 'first', { done: true }), row(4, 'last')] }]);
  assert.equal(state.work[convId], list);
  assert.equal(list[0], first);
  assert.deepEqual(list, [{ id: 'first', done: true }, { id: 'last' }]);
});

test('placing a live entry into its historical slot merges it with earlier pages and later live entries', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  const row = (index, entryId) => ({ index, entry: { id: entryId } });
  placeWorkPages(state, convId, cache, [], [{ seq: 1, entries: [row(2, 'middle')] }]);
  for (const [id, seq] of [
    ['known', 2],
    ['latest', 3],
  ]) {
    hearWork(state, 'work.add', { convId, entry: { id } }, seq);
  }
  const latest = state.work[convId].at(-1);
  placeWorkPages(state, convId, cache, [], [{ seq: 2, entries: [row(0, 'first'), row(1, 'known')] }]);
  assert.deepEqual(
    state.work[convId].map((entry) => entry.id),
    ['first', 'known', 'middle', 'latest'],
  );
  assert.equal(state.work[convId].at(-1), latest);
});
