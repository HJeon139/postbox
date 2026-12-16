// Work pages and the live stream arrive independently (#2112). Keep the sequence of each loaded
// entry and the patches heard during a request, including patches for entries the page didn’t have.

import { applyWorkOverview } from './work-overview-live.mjs';

const byState = new WeakMap();

/** @param {any} state @param {string} convId */
export function workCache(state, convId) {
  let rooms = byState.get(state);
  if (!rooms) byState.set(state, (rooms = new Map()));
  if (!rooms.has(convId)) rooms.set(convId, { byId: new Map(), ordered: [], requests: new Set(), overviewRequests: new Set(), readers: new Set() });
  return rooms.get(convId);
}

/** @param {any} state @param {string} convId */
export function forgetWork(state, convId) {
  byState.get(state)?.delete(convId);
  delete state.work[convId];
}

/** @param {any} state @param {string} convId @param {any} cache */
export function holdsWork(state, convId, cache) {
  return byState.get(state)?.get(convId) === cache;
}

/** @param {any} state @param {string} type @param {any} data @param {number} seq */
export function hearWork(state, type, data, seq) {
  const { convId } = data;
  const cache = byState.get(state)?.get(convId);
  if (!cache) return false;
  const id = type === 'work.add' ? data.entry.id : data.id;
  const known = cache.byId.get(id);
  const overview = cache.overviews?.get('');
  const watched = overview || cache.overviewRequests.size;
  const was = watched && type === 'work.patch' && known && known.seq < seq ? { ...known.entry } : null;
  const changed = applyLiveEntry(state, cache, type, data, id, known, seq);
  if (!watched) return changed || cache.readers.size > 0;
  const event = { type, data: type === 'work.add' ? { ...data, entry: { ...data.entry } } : data, seq, known: was };
  for (const pending of cache.overviewRequests) pending.push(event);
  if (overview) applyWorkOverview(overview, event, state.work[convId] ?? []);
  return changed || Boolean(watched);
}

function applyLiveEntry(state, cache, type, data, id, known, seq) {
  const { convId } = data;
  if (known && known.seq >= seq) return false;
  if (type === 'work.add') {
    if (known) return false;
    const record = { entry: data.entry, seq, index: Number.POSITIVE_INFINITY, order: seq };
    cache.byId.set(id, record);
    cache.ordered.push(record);
    (state.work[convId] ??= []).push(data.entry);
    return true;
  }
  for (const request of cache.requests) request.push({ id, seq, patch: data.patch });
  if (!known) return false;
  Object.assign(known.entry, data.patch);
  known.seq = seq;
  return true;
}

export function placeWorkOverview(cache, before, answer, events, entries) {
  cache.overviews ??= new Map();
  const current = cache.overviews.get(before);
  if (current && current.readSeq > answer.seq) return;
  answer.readSeq = answer.seq;
  answer.earlier = Boolean(before);
  for (const event of events) applyWorkOverview(answer, event, entries);
  cache.overviews.set(before, answer);
}

/** @param {any} state @param {string} convId @param {any} cache @param {any[]} patches @param {any[]} pages */
export function placeWorkPages(state, convId, cache, patches, pages) {
  const newer = new Map();
  for (const heard of patches) {
    const list = newer.get(heard.id) ?? [];
    list.push(heard);
    newer.set(heard.id, list);
  }
  const inserted = new Set();
  const changed = new Set();
  for (const page of pages) applyPage(cache, newer, page, inserted, changed);
  placeRecords(state, convId, cache, inserted, changed);
}

function compareRecords(a, b) {
  return a.index === b.index ? (a.order ?? a.seq) - (b.order ?? b.seq) : a.index - b.index;
}

// Ordinary replacements keep both the entry and the array. A new suffix extends the existing indexes;
// only a page inserted into older positions requires a new array, merged from already ordered records.
function placeRecords(state, convId, cache, inserted, changed) {
  const additions = [...new Set([...inserted, ...changed])].sort(compareRecords);
  const { ordered } = cache;
  if (!additions.length && state.work[convId]) return;
  if (!changed.size && state.work[convId] && (!ordered.length || compareRecords(ordered.at(-1), additions[0]) <= 0)) {
    for (const record of additions) {
      ordered.push(record);
      state.work[convId].push(record.entry);
    }
    return;
  }
  const merged = [];
  let next = 0;
  for (const record of ordered) {
    if (changed.has(record)) continue;
    while (next < additions.length && compareRecords(additions[next], record) <= 0) merged.push(additions[next++]);
    merged.push(record);
  }
  while (next < additions.length) merged.push(additions[next++]);
  cache.ordered = merged;
  state.work[convId] = merged.map(({ entry }) => entry);
}

function applyPage(cache, newer, { entries, seq }, inserted, changed) {
  for (const { entry, index } of entries) {
    let record = cache.byId.get(entry.id);
    if (record) {
      if (record.index !== index && !inserted.has(record)) changed.add(record);
      record.index = index;
      if (record.seq >= seq) continue;
      Object.assign(record.entry, entry);
      record.seq = seq;
    } else {
      record = { entry, index, seq };
      inserted.add(record);
      cache.byId.set(entry.id, record);
    }
    for (const heard of newer.get(entry.id) ?? []) {
      if (heard.seq <= record.seq) continue;
      Object.assign(record.entry, heard.patch);
      record.seq = heard.seq;
    }
  }
}
