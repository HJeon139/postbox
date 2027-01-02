// Whether the person is away from Postbox, not only from one room (designs/architecture/stand-in.md, “When a room is
// stuck on the person”): their newest message or answer anywhere, kept as one leaf as each lands, so the stand-in doesn’t
// answer in one room while they write in another. After a restart the leaf is found once, from each thread’s index of
// the person’s words.

import { isPersons } from '../shared/marked-items.mjs';
import { newestWord } from './stand-in-waits.mjs';

/** Each runtime’s leaf: when the person last wrote or answered anywhere. @type {WeakMap<object, number>} */
const leaves = new WeakMap();
/** The cards and reviews the stand-in is answering now, whose answer lines aren’t the person’s. @type {WeakMap<object, Set<string>>} */
const answering = new WeakMap();
/** The runtimes whose leaf is listened for. */
const heard = new WeakSet();

/**
 * Whether an answer line is the stand-in’s: marked so, or, as it’s written and before it’s marked, one answering an
 * item the stand-in is answering now. @param {any} rt @param {any} item
 */
export const standInAnswer = (rt, item) => item?.kind === 'voice' && (Boolean(item.standIn) || Boolean(answering.get(rt)?.has(item.blockItemId)));

/** Keeps the leaf as the person’s messages and answers land. @param {any} rt */
export function listenAway(rt) {
  if (heard.has(rt)) return;
  heard.add(rt);
  rt.bus.on('item.added', ({ item }) => {
    if (!isPersons(item) || (item.kind === 'voice' && answering.get(rt)?.has(item.blockItemId))) return;
    leaves.set(rt, Math.max(leaves.get(rt) ?? 0, item.at ?? 0));
  });
}

/**
 * When the person last wrote or answered anywhere in Postbox: the leaf, or, the first time after a restart, each
 * thread’s newest word of theirs. @param {any} rt @returns {number}
 */
export function personAt(rt) {
  const kept = leaves.get(rt);
  if (kept !== undefined) return kept;
  let at = 0;
  for (const t of Object.values(rt.store.pending.threads())) at = Math.max(at, newestWord(rt.store.pending.items(/** @type {any} */ (t).id)).at);
  leaves.set(rt, at);
  return at;
}

/**
 * Runs the stand-in’s answer to an item, whose answer line, written as the person’s path writes it and marked after,
 * isn’t taken for the person’s own. @template T @param {any} rt @param {string} itemId @param {() => T} run @returns {T}
 */
export function answeringFor(rt, itemId, run) {
  const set = answering.get(rt) ?? new Set();
  answering.set(rt, set.add(itemId));
  /** @type {any} */
  let out;
  try {
    out = run();
  } finally {
    if (out instanceof Promise) out.finally(() => set.delete(itemId)).catch(() => {});
    else set.delete(itemId);
  }
  return out;
}
