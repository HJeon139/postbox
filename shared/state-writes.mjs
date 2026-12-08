// Reducer writes report the slots they change while the store writes a snapshot. A reducer call is synchronous,
// so the observer belongs only to that call. Replay and the browser use the same writes without an observer.

/** @typedef {(record: any, key: string, deleting?: boolean) => void} Observer */
/** @type {Observer | undefined} */
let observer;

/** @param {Observer} next @template T @param {() => T} apply */
export function observeWrites(next, apply) {
  const previous = observer;
  observer = next;
  try {
    return apply();
  } finally {
    observer = previous;
  }
}

/** @template T @param {any} record @param {string | number} key @param {T} value @returns {T} */
export function setField(record, key, value) {
  observer?.(record, String(key));
  record[key] = value;
  return value;
}

/** @param {any} record @param {string} key */
export function deleteField(record, key) {
  if (!record || !Object.hasOwn(record, key)) return;
  observer?.(record, String(key), true);
  delete record[key];
}

/** @template {object} T @param {T} record @param {any} patch */
export function assignFields(record, patch) {
  if (observer) for (const key of Object.keys(patch ?? {})) observer(record, key);
  return Object.assign(record, patch);
}

/** @template T @param {T[]} items @param {T} value */
export function appendField(items, value) {
  observer?.(items, 'length');
  return items.push(value);
}

/** @template T @param {T[]} items @param {number} at @param {T} value */
export function insertField(items, at, value) {
  if (observer) {
    observer(items, 'length');
    for (let i = at; i < items.length; i++) observer(items, String(i));
  }
  items.splice(at, 0, value);
}
