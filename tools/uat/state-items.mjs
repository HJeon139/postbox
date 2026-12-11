// The demo and UAT checks need the recorded items and work that /api/state leaves for the views
// to fetch by range. Read those ledgers for the checks and put them back into the tool’s state.

/**
 * The state with every thread’s items. A thread deleted between the two reads has none.
 * @param {any} state  /api/state’s state @param {(path: string) => Promise<any>} get  a GET on the run’s Postbox, as JSON
 */
export async function withItems(state, get) {
  const ids = Object.keys(state?.threads ?? {});
  const lists = await Promise.all(ids.map((id) => get(`/api/threads/${encodeURIComponent(id)}/items?limit=all`)));
  return { ...state, items: Object.fromEntries(ids.map((id, i) => [id, Array.isArray(lists[i]?.items) ? lists[i].items : []])) };
}

/** @param {string} id @param {(path: string) => Promise<any>} get */
async function workOf(id, get) {
  const query = new URLSearchParams({ limit: '500' });
  const entries = new Map();
  let before;
  do {
    const answer = await get(`/api/threads/${encodeURIComponent(id)}/work?${query}`);
    if (!Array.isArray(answer?.entries)) break;
    for (const row of answer.entries) if (!entries.has(row.entry.id)) entries.set(row.entry.id, row);
    before = answer.before;
    if (before) query.set('before', before);
  } while (before);
  return [...entries.values()].sort((a, b) => a.index - b.index).map(({ entry }) => entry);
}

/** @param {{ state: any, workRooms?: string[] }} answer @param {(path: string) => Promise<any>} get */
export async function withHistory({ state, workRooms }, get) {
  const rooms = workRooms ?? [];
  const [withMessages, work] = await Promise.all([withItems(state, get), Promise.all(rooms.map((id) => workOf(id, get)))]);
  return workRooms ? { ...withMessages, work: Object.fromEntries(rooms.map((id, i) => [id, work[i]])) } : withMessages;
}
