// Work pages and the live stream arrive independently (#2112). Keep the sequence of each loaded
// entry and the patches heard during a request, including patches for entries the page didn’t have.

const byState = new WeakMap();

/** @param {any} state @param {string} convId */
export function workCache(state, convId) {
  let rooms = byState.get(state);
  if (!rooms) byState.set(state, (rooms = new Map()));
  if (!rooms.has(convId)) rooms.set(convId, { byId: new Map(), requests: new Set() });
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
  if (known && known.seq >= seq) return false;
  if (type === 'work.add') {
    if (known) return false;
    cache.byId.set(id, { entry: data.entry, seq, index: Number.POSITIVE_INFINITY, order: seq });
    (state.work[convId] ??= []).push(data.entry);
    return true;
  }
  for (const request of cache.requests) request.push({ id, seq, patch: data.patch });
  if (!known) return false;
  Object.assign(known.entry, data.patch);
  known.seq = seq;
  return true;
}

/** @param {any} state @param {string} convId @param {any} cache @param {any[]} patches @param {any[]} pages */
export function placeWorkPages(state, convId, cache, patches, pages) {
  const newer = new Map();
  for (const heard of patches) {
    const list = newer.get(heard.id) ?? [];
    list.push(heard);
    newer.set(heard.id, list);
  }
  for (const page of pages) applyPage(cache, newer, page);
  const records = [...cache.byId.values()].sort((a, b) => (a.index === b.index ? a.order - b.order : a.index - b.index));
  state.work[convId] = records.map(({ entry }) => entry);
}

/** @param {any} cache @param {Map<string, any[]>} newer @param {any} answer */
function applyPage(cache, newer, { entries, seq }) {
  for (const { entry, index } of entries) {
    const known = cache.byId.get(entry.id);
    if (known && known.seq >= seq) {
      known.index = index;
      continue;
    }
    const record = { entry, index, seq };
    for (const heard of newer.get(entry.id) ?? []) {
      if (heard.seq <= seq) continue;
      Object.assign(record.entry, heard.patch);
      record.seq = heard.seq;
    }
    cache.byId.set(entry.id, record);
  }
}
