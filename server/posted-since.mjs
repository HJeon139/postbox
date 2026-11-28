// “Posted since” (designs/rooms-at-scale.md, “What an entry is”): the sender’s posts finalized after the entry arrived.
// Each final post and entry records its own position once. A take finds the posts without patching each waiting entry.

import { arrival } from './turn-batch.mjs';

/** @typedef {[number, number]} Position */

/**
 * An event’s position, captured before its write: the last committed sequence, then call order. While a commit
 * holds several writes their first number can tie. After a restart each saved position’s own event is already
 * committed, so the new sequence is higher even though the in-memory counter starts over.
 * @param {import('./store.mjs').Store} store @returns {Position}
 */
export const postPosition = (store) => [store.state.seq, arrival()];

/** @param {Position} a @param {Position} b */
const compare = (a, b) => a[0] - b[0] || a[1] - b[1];

/**
 * The sender’s posts in finalization order, counted from when this entry actually entered the inbox. An Allow can
 * deliver an older message, and a reply that started streaming earlier may finish after this entry arrived.
 * @param {import('./store.mjs').Store} store
 * @param {{ threadId: string, itemId?: string, from?: string, postCursor?: Position, postedSince?: string[] }} e
 */
export function postedSince(store, e) {
  if (!e.from || e.from === 'you') return [];
  const items = store.pending.items(e.threadId);
  const own = e.itemId ? items.find((item) => item.id === e.itemId) : null;
  const already = new Set(e.postedSince);
  const newer = items.filter((item) => {
    if (item.kind !== 'agent' || item.handle !== e.from || item.id === e.itemId || !item.postFinal || already.has(item.id)) return false;
    if (item.turnId && own && (item.turnId === own.turnId || item.turnId === own.fromTurnId)) return false;
    return !e.postCursor || compare(item.postFinal, e.postCursor) > 0;
  });
  newer.sort((a, b) => compare(a.postFinal, b.postFinal));
  return [...already, ...newer.map((item) => item.id)];
}
