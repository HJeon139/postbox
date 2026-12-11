import assert from 'node:assert/strict';
import { test } from 'node:test';
import { forgetWork, hearWork, holdsWork, placeWorkOverview, placeWorkPages, workCache } from '../app/js/work-cache.mjs';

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

test('overview installation applies work received after the read, once and in stream order', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  const delayed = [];
  cache.overviewRequests.add(delayed);
  const entry = { kind: 'command', id: 'early', turnId: 'tr', state: 'running', command: 'npm test' };
  hearWork(state, 'work.add', { convId, entry }, 12);
  hearWork(state, 'work.patch', { convId, id: entry.id, patch: { state: 'failed', exit: 11 } }, 13);
  const overview = { seq: 11, latestTurn: 'tr', commandCount: 0, failedCount: 0, latestAlerts: 0, commands: [] };
  placeWorkOverview(cache, '', overview, delayed, state.work[convId]);
  assert.equal(overview.seq, 13);
  assert.equal(overview.commandCount, 1);
  assert.equal(overview.failedCount, 1);
  assert.equal(overview.latestAlerts, 1);
  assert.equal(overview.failedNow, true);
  assert.equal(overview.commands[0].exit, 11);
  placeWorkOverview(cache, '', { seq: 10 }, [], state.work[convId]);
  assert.equal(cache.overviews.get(''), overview);
});

test('a patch can update an old command’s overview while its raw entry is absent', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  const overview = { seq: 11, latestTurn: 'tr', commandCount: 50, failedCount: 2, latestAlerts: 0, commands: [] };
  placeWorkOverview(cache, '', overview, [], []);
  const prior = { kind: 'command', id: 'older', turnId: 'previous', state: 'background', command: 'npm test' };
  assert.equal(hearWork(state, 'work.patch', { convId, id: prior.id, prior, patch: { state: 'failed' } }, 12), true);
  assert.equal(overview.commandCount, 50);
  assert.equal(overview.failedCount, 3);
  assert.equal(overview.latestAlerts, 0);
  assert.equal(overview.commands[0].id, prior.id);
  assert.equal(state.work[convId], undefined);
});

test('a backlog patch without prior for an unheld entry marks the overview stale for refresh', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  const overview = { seq: 11, latestTurn: 'tr', commandCount: 50, failedCount: 2, latestAlerts: 0, commands: [] };
  placeWorkOverview(cache, '', overview, [], []);
  // A live patch for a kind that needs no prior (e.g. commit or remote edit) carries `prior: null` and does not mark stale.
  assert.equal(hearWork(state, 'work.patch', { convId, id: 'we_1', prior: null, patch: { tools: 2 } }, 12), true);
  assert.equal(overview.stale, undefined);
  assert.equal(overview.seq, 12);
  // A backlog patch omits `prior` (`undefined`) and marks the overview stale for a debounced refresh.
  assert.equal(hearWork(state, 'work.patch', { convId, id: 'tu_old', patch: { ms: 900, costUsd: 1.5 } }, 13), true);
  assert.equal(overview.stale, true);
  assert.equal(overview.seq, 13);
});

test('#2194 older or repeated events do not double-apply to the overview', () => {
  const state = { work: {} };
  const cache = workCache(state, convId);
  const overview = { seq: 15, latestTurn: 'tr', commandCount: 5, failedCount: 1, latestAlerts: 0, commands: [] };
  placeWorkOverview(cache, '', overview, [], []);
  const entry = { kind: 'command', id: 'dup', turnId: 'tr', state: 'failed', command: 'npm test' };
  hearWork(state, 'work.add', { convId, entry }, 14);
  hearWork(state, 'work.add', { convId, entry }, 15);
  assert.equal(overview.commandCount, 5);
  assert.equal(overview.failedCount, 1);
});
