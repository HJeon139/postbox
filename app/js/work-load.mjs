// Ask for work only when its turn, pane, or direct link is drawn. A resync replaces the state, so
// neither an old answer nor an old load’s completed mark applies to the new history.

import { client } from './client.mjs';
import { holdsWork, placeWork, workCache } from './work-cache.mjs';

const loads = new WeakMap();
const completed = new WeakMap();
const queues = new WeakMap();
const TURN_BATCH = 40;
const turnKey = (turn) => new URLSearchParams({ turn }).toString();

client.on(({ type, data }) => {
  if (type !== 'work.add' || data.entry.kind !== 'change') return;
  const { convId, entry } = data;
  // A live change can name a file from before this page loaded.
  if (!workCache(client.state, convId).byId.has(entry.fileId)) void loadWork(convId, { entry: entry.fileId });
});

/** @param {string} convId @param {string|null} turnId */
export function workLoaded(convId, turnId) {
  const done = completed.get(workCache(client.state, convId));
  return Boolean(done?.has('') || (turnId && done?.has(turnKey(turnId))));
}

/** @param {string} convId @param {{ entry?: string, turn?: string, turns?: string[] }} [scope] */
export function loadWork(convId, scope = {}) {
  const { state, epoch } = client;
  const cache = workCache(state, convId);
  if (!loads.has(cache)) loads.set(cache, new Map());
  const asked = loads.get(cache);
  const q = new URLSearchParams();
  if (scope.entry) q.set('entry', scope.entry);
  const turns = scope.turns ?? (scope.turn ? [scope.turn] : []);
  for (const turn of turns) q.append('turn', turn);
  const key = q.toString();
  if (asked.has(key)) return asked.get(key);

  q.set('limit', '500');
  const current = () => state === client.state && epoch === client.epoch && holdsWork(state, convId, cache);
  const run = async () => {
    do {
      const heard = [];
      cache.requests.add(heard);
      try {
        const response = await fetch(`/api/threads/${encodeURIComponent(convId)}/work?${q}`, { cache: 'no-store' });
        if (!response.ok) return response.status === 404 ? 'gone' : 'failed';
        const answer = await response.json();
        if (!current() || answer.epoch !== epoch) return 'stale';
        placeWork(state, cache, heard, answer);
        if (!answer.before) {
          if (!completed.has(cache)) completed.set(cache, new Set());
          const done = completed.get(cache);
          done.add(key);
          for (const turn of turns) done.add(turnKey(turn));
        }
        client.emit({ type: 'work.load', data: { convId, ...scope } });
        if (!answer.before) return 'loaded';
        q.set('before', answer.before);
      } finally {
        cache.requests.delete(heard);
      }
    } while (current());
    return 'stale';
  };
  const promise = run()
    .catch(() => 'failed')
    .then((status) => {
      if (status === 'failed') asked.delete(key);
      return status;
    });
  asked.set(key, promise);
  return promise;
}

/** Requests for turns mounted together share a bounded read. @param {string} convId @param {string} turn */
export function loadTurnWork(convId, turn) {
  if (workLoaded(convId, turn)) return;
  const state = client.state;
  const cache = workCache(state, convId);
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
export function workAffects({ convId, turn, turns }, conv, id) {
  return convId === conv && (turns ? turns.includes(id) : !turn || turn === id);
}
