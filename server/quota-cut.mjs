// The replies a quota cut off that still wait to go again (quota-again.mjs, #2344), read on their own so what decides
// whether a temporary agent is done (child-waits.mjs) needn’t import what sends them again (#2556).

/** @typedef {{ threadId: string, itemId: string, started?: string[] }} Cut */

/** The refused replies that still wait to go again, oldest first. @param {any} rt @param {any} se @returns {Cut[]} */
export const cutOffOf = (rt, se) =>
  (se?.quotaCut ?? []).filter((/** @type {Cut} */ { threadId, itemId }) => {
    const it = rt.store.pending.item(threadId, itemId);
    return it?.status === 'failed' && !it.dismissed;
  });
