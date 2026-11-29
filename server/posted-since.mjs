// “Posted since” (designs/rooms-at-scale.md, “What an entry is”): each final post and entry records its own position.
// A thread’s index groups final posts by sender, in finalization order, so a take can start at the entry’s cursor.

import { REJECTED } from './store-reject.mjs';
import { arrival } from './turn-batch.mjs';

/** @typedef {[number, number]} Position */
/** @typedef {{ id: string, turnId?: string, position: Position }} Post */
/** @typedef {Map<string, Post[]>} Senders */
/** @typedef {import('./store.mjs').Store} Store */

/**
 * An event’s position, captured before its write: the last committed sequence, then call order. While a commit
 * holds several writes their first number can tie. After a restart each saved position’s own event is already
 * committed, so the new sequence is higher even though the in-memory counter starts over.
 * @param {Store} store @returns {Position}
 */
export const postPosition = (store) => [store.state.seq, arrival()];

/** @param {Position} a @param {Position} b */
const compare = (a, b) => a[0] - b[0] || a[1] - b[1];

/** @type {WeakMap<Store, Map<string, Senders>>} */
const byStore = new WeakMap();

/** @param {Store} store */
function indexOf(store) {
  const found = byStore.get(store);
  if (found) return found;
  /** @type {Map<string, Senders>} */
  const index = new Map();
  byStore.set(store, index);
  store.onReload(() => index.clear());
  store.subscribe(({ type, data }) => {
    if (type === REJECTED) index.clear();
    if (type === 'remove' && data?.kind === 'thread') index.delete(data.id);
  });
  return index;
}

/** @param {Senders} senders @param {any} item @param {Position} position */
function add(senders, item, position) {
  let posts = senders.get(item.handle);
  if (!posts) senders.set(item.handle, (posts = []));
  posts.push({ id: item.id, turnId: item.turnId, position });
}

/**
 * Stamp a final agent message and append to a warm index at the same point, including while its write is held.
 * @param {Store} store @param {string} threadId @param {any} item @returns {Position|undefined}
 */
export function finalPosition(store, threadId, item) {
  if (item.kind !== 'agent' || !item.handle) return undefined;
  const position = postPosition(store);
  const senders = byStore.get(store)?.get(threadId);
  if (senders) add(senders, item, position);
  return position;
}

/** An item may have changed on move. Drop the index before the move can be read, including behind a commit. */
export function forgetPosts(/** @type {Store} */ store, /** @type {string} */ threadId) {
  byStore.get(store)?.delete(threadId);
}

/** @param {Store} store @param {string} threadId */
function postsIn(store, threadId) {
  const index = indexOf(store);
  const found = index.get(threadId);
  if (found) return found;
  /** @type {Senders} */
  const senders = new Map();
  for (const item of store.pending.items(threadId)) if (item.postFinal && item.kind === 'agent' && item.handle) add(senders, item, item.postFinal);
  for (const posts of senders.values()) posts.sort((a, b) => compare(a.position, b.position));
  index.set(threadId, senders);
  return senders;
}

/** @param {Post[]} posts @param {Position|undefined} cursor */
function after(posts, cursor) {
  if (!cursor) return 0;
  let from = 0;
  let to = posts.length;
  while (from < to) {
    const mid = from + Math.floor((to - from) / 2);
    if (compare(posts[mid].position, cursor) <= 0) from = mid + 1;
    else to = mid;
  }
  return from;
}

/**
 * The sender’s posts in finalization order, counted from when this entry actually entered the inbox. An Allow can
 * deliver an older message, and a reply that started streaming earlier may finish after this entry arrived.
 * @param {Store} store
 * @param {{ threadId: string, itemId?: string, from?: string, postCursor?: Position, postedSince?: string[] }} e
 */
export function postedSince(store, e) {
  if (!e.from || e.from === 'you') return [];
  const posts = postsIn(store, e.threadId).get(e.from) ?? [];
  const own = e.itemId ? store.pending.item(e.threadId, e.itemId) : null;
  const already = new Set(e.postedSince);
  for (let i = after(posts, e.postCursor); i < posts.length; i++) {
    const { id, turnId } = posts[i];
    if (id === e.itemId || (turnId && own && (turnId === own.turnId || turnId === own.fromTurnId))) continue;
    already.add(id);
  }
  return [...already];
}
