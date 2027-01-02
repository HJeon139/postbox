// Which Updates a runtime has (updates.mjs): none unless Postbox’s starter runs it (own-updates.mjs).

/** @type {WeakMap<object, import('./updates.mjs').Updates>} */
const held = new WeakMap();

/** @param {object} rt */
export const updatesOf = (rt) => held.get(rt) ?? null;
/** @param {object} rt @param {import('./updates.mjs').Updates} updates */
export const holdUpdates = (rt, updates) => void held.set(rt, updates);
