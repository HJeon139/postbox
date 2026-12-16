// Ask for work only when its turn, pane, or direct link is drawn. A resync replaces the state, so
// neither an old answer nor an old load’s completed mark applies to the new history.

import { client } from './client.mjs';
import { h } from './dom.mjs';
import { forgetWork, holdsWork, placeWorkOverview, placeWorkPages, workCache } from './work-cache.mjs';

const loads = new WeakMap();
const completed = new WeakMap();
const failures = new WeakMap();
const queues = new WeakMap();
const listedTurns = new WeakMap();
const refreshTimers = new WeakMap();
const TURN_BATCH = 40;
const RETRY_DELAY = [500, 1000, 2000, 4000];
const OVERVIEW_DEBOUNCE_MS = 800;
const OVERVIEW_CAP_MS = 2000;
const turnKey = (turn) => new URLSearchParams({ turn }).toString();

client.on(({ type, data }) => {
  if (type === 'connection' && client.connection === 'open') {
    for (const convId of client.open.keys()) retryWork(convId);
  }
  if (type === 'turn.archive') return reloadArchivedRoom(data.convId);
  if (type !== 'work.add' || data.entry.kind !== 'change') return;
  const { convId, entry } = data;
  // A live change can name a file from before this page loaded.
  if (!workCache(client.state, convId).byId.has(entry.fileId)) void loadWork(convId, { entry: entry.fileId });
});

// Archive can remove entries and shift every later position. Neither a loaded page nor a reply
// already in flight can be placed at those old positions.
function reloadArchivedRoom(convId) {
  const state = client.state;
  const cache = workCache(state, convId);
  const reads = [...(loads.get(cache)?.values() ?? [])];
  const waiting = queues.get(cache);
  forgetWork(state, convId);
  for (const { scope } of reads) void loadWork(convId, scope);
  for (const turn of waiting ?? []) loadTurnWork(convId, turn);
  if (reads.length) client.emit({ type: 'work.load', data: { convId } });
}

function retryFailure(state, convId, cache, key, failure) {
  clearTimeout(failure.timer);
  if (state !== client.state || !holdsWork(state, convId, cache) || failures.get(cache)?.get(key) !== failure) return;
  if (failure.running) return;
  failure.running = true;
  loads.get(cache)?.delete(key);
  void loadWork(convId, failure.scope);
  client.emit({ type: 'work.load', data: { convId, ...failure.scope } });
}

/** @param {string} convId @param {{ entry?: string, turn?: string|null }} [only] */
export function retryWork(convId, only) {
  const state = client.state;
  const cache = workCache(state, convId);
  for (const [key, failure] of failures.get(cache) ?? []) {
    if (only?.entry && failure.scope.entry !== only.entry) continue;
    if (only?.turn && !(failure.scope.turns ?? [failure.scope.turn]).includes(only.turn)) continue;
    retryFailure(state, convId, cache, key, failure);
  }
}

/** Stops pending and in-flight pane retries when the Work pane closes (#2194). @param {string} convId */
export function cancelWorkRetries(convId) {
  const cache = workCache(client.state, convId);
  const failed = failures.get(cache);
  const asked = loads.get(cache);
  for (const [key, req] of asked ?? []) {
    if (req.scope.entry || req.scope.turn || req.scope.turns) continue;
    req.canceled = true;
    asked.delete(key);
  }
  for (const [key, failure] of failed ?? []) {
    if (failure.scope.entry || failure.scope.turn || failure.scope.turns) continue;
    clearTimeout(failure.timer);
    failed.delete(key);
  }
}

/** @param {string} convId @param {string|null} turnId */
export function workFailureNotice(convId, turnId) {
  const cache = workCache(client.state, convId);
  const failed = failures.get(cache);
  const listed = listedTurns.get(cache);
  const missing = [...(failed?.values() ?? [])].some(({ scope, timer, running }) => {
    if (timer || running || scope.entry) return false;
    const target = scope.turns ? (scope.turns.findLast((t) => listed?.has(t)) ?? scope.turns.at(-1)) : (scope.turn ?? null);
    return target === turnId;
  });
  if (!missing) return null;
  return h('p.empty-note', 'Work couldn’t load. ', h('button.btn.sm', { type: 'button', onclick: () => retryWork(convId, { turn: turnId }) }, 'Retry'));
}

/** @param {string} convId @param {string|null} turnId */
export function workLoadNotice(convId, turnId = null) {
  return workFailureNotice(convId, turnId) ?? h('p.empty-note', 'Loading Work…');
}

function workResult(state, convId, cache, key, scope, status) {
  if (!failures.has(cache)) failures.set(cache, new Map());
  const failed = failures.get(cache);
  const previous = failed.get(key);
  clearTimeout(previous?.timer);
  if (status !== 'failed') {
    failed.delete(key);
    return;
  }
  const attempt = (previous?.attempt ?? -1) + 1;
  const failure = { scope, attempt, timer: 0, running: false };
  failed.set(key, failure);
  const delay = RETRY_DELAY[attempt];
  if (delay) failure.timer = window.setTimeout(() => retryFailure(state, convId, cache, key, failure), delay);
}

/** @param {string} convId @param {string} [before] */
export function workOverview(convId, before = '') {
  return workCache(client.state, convId).overviews?.get(before) ?? null;
}

export function refreshOverview(convId, scope) {
  const cache = workCache(client.state, convId);
  const asked = loads.get(cache);
  const key = overviewQuery(scope).toString();
  const pending = asked?.get(key);
  if (pending && !pending.done) {
    pending.refresh = true;
    return pending.promise;
  }
  if (pending?.done && !failures.get(cache)?.has(key)) asked.delete(key);
  return loadWork(convId, scope);
}

/** Debounces an overview refresh (800 ms) while capping the total wait at 2 s so a steady stream never starves it. */
export function scheduleOverviewRefresh(convId, selected) {
  const cache = workCache(client.state, convId);
  const prev = refreshTimers.get(cache);
  clearTimeout(prev?.timer);
  const now = Date.now();
  const due = prev?.due || now + OVERVIEW_CAP_MS;
  const wait = Math.min(OVERVIEW_DEBOUNCE_MS, Math.max(0, due - now));
  const timer = window.setTimeout(() => {
    refreshTimers.delete(cache);
    void refreshOverview(convId, { overview: true, selected });
  }, wait);
  refreshTimers.set(cache, { timer, due });
}

export function cancelOverviewRefresh(convId) {
  const cache = workCache(client.state, convId);
  clearTimeout(refreshTimers.get(cache)?.timer);
  refreshTimers.delete(cache);
}

function overviewQuery({ before, selected }) {
  const query = new URLSearchParams({ overview: '' });
  if (before) query.set('before', before);
  if (selected) query.set('turn', selected);
  return query;
}

export function workLoaded(convId, turnId) {
  const done = completed.get(workCache(client.state, convId));
  return Boolean(done?.has('') || (turnId && done?.has(turnKey(turnId))));
}

function workQuery(scope) {
  const q = scope.overview ? overviewQuery(scope) : new URLSearchParams();
  if (scope.entry) q.set('entry', scope.entry);
  const turns = scope.turns ?? (scope.turn ? [scope.turn] : []);
  for (const turn of turns) q.append('turn', turn);
  return { q, turns };
}

/** @param {string} convId @param {{ entry?: string, turn?: string, turns?: string[], overview?: boolean, before?: string, selected?: string }} [scope] */
export function loadWork(convId, scope = {}) {
  const { state, epoch } = client;
  const cache = workCache(state, convId);
  if (!loads.has(cache)) loads.set(cache, new Map());
  const asked = loads.get(cache);
  const { q, turns } = workQuery(scope);
  const key = q.toString();
  if (asked.has(key)) return asked.get(key).promise;

  q.set('limit', '500');
  /** @type {{ scope: any, promise: Promise<string> | null, canceled: boolean, done: boolean, refresh: boolean }} */
  const request = { scope, promise: null, canceled: false, done: false, refresh: false };
  const current = () => !request.canceled && state === client.state && epoch === client.epoch && holdsWork(state, convId, cache);
  const run = async () => {
    const pages = [];
    const heard = [];
    const requests = scope.overview ? cache.overviewRequests : cache.requests;
    requests.add(heard);
    try {
      while (current()) {
        const response = await fetch(`/api/threads/${encodeURIComponent(convId)}/work?${q}`, { cache: 'no-store' });
        if (!response.ok) return response.status === 404 ? 'gone' : 'failed';
        const answer = await response.json();
        if (!current() || answer.epoch !== epoch) return 'stale';
        if (scope.overview) {
          placeWorkOverview(cache, scope.before ?? '', answer, heard, state?.work[convId] ?? []);
          return 'loaded';
        }
        pages.push(answer);
        if (!answer.before) break;
        q.set('before', answer.before);
      }
      if (!current()) return 'stale';
      placeWorkPages(state, convId, cache, heard, pages);
      if (!completed.has(cache)) completed.set(cache, new Set());
      const done = completed.get(cache);
      done.add(key);
      for (const turn of turns) done.add(turnKey(turn));
      return 'loaded';
    } finally {
      requests.delete(heard);
    }
  };
  const promise = run()
    .catch(() => 'failed')
    .then((status) => {
      if (current() && asked.get(key) === request) {
        request.done = true;
        workResult(state, convId, cache, key, scope, status);
        client.emit({ type: 'work.load', data: { convId, ...scope } });
        if (request.refresh && status === 'loaded') void refreshOverview(convId, scope);
      }
      return status;
    });
  request.promise = promise;
  asked.set(key, request);
  return promise;
}

/** Requests for turns mounted together share a bounded read. @param {string} convId @param {string} turn @param {{ listed?: boolean }} [opts] */
export function loadTurnWork(convId, turn, { listed = false } = {}) {
  const state = client.state;
  const cache = workCache(state, convId);
  if (listed) {
    if (!listedTurns.has(cache)) listedTurns.set(cache, new Set());
    listedTurns.get(cache).add(turn);
  }
  if (workLoaded(convId, turn)) return;
  if (!queues.has(cache)) {
    const waiting = new Set();
    queues.set(cache, waiting);
    queueMicrotask(() => void loadTurns(state, convId, cache, waiting));
  }
  queues.get(cache).add(turn);
}

async function loadTurns(state, convId, cache, waiting) {
  while (waiting.size && state === client.state && holdsWork(state, convId, cache)) {
    const turns = [];
    for (const turn of waiting) {
      waiting.delete(turn);
      if (!workLoaded(convId, turn)) turns.push(turn);
      if (turns.length >= TURN_BATCH) break;
    }
    if (turns.length) await loadWork(convId, { turns });
  }
  queues.delete(cache);
}

/** Whether a work load can affect a turn’s record or rows. */
export function workAffects({ convId, turn, turns, overview }, conv, id) {
  return !overview && convId === conv && (turns ? turns.includes(id) : !turn || turn === id);
}
