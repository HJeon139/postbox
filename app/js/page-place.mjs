// Where the person was reading in each transcript, kept while its view is rebuilt around it (opening or closing the
// pane), so a rebuild doesn’t move them; and where they read now, for a resync to load (client.mjs).

/** @typedef {{ anchor: { key: string, at: number }, unseen: number }} Place  a message, and where it was in the window */

/** @type {Map<string, Place>} */
const kept = new Map();
/** What gives each mounted transcript’s place, or null while it follows the end. @type {Map<string, () => Place | null>} */
const mounted = new Map();
const keyOf = (/** @type {string} */ threadId, /** @type {boolean} */ inPanel) => `${inPanel}:${threadId}`;

/** Where a transcript about to mount was, if it’s rebuilt. @param {string} threadId @param {boolean} inPanel */
export const placeOf = (threadId, inPanel) => kept.get(keyOf(threadId, inPanel));
/** The message the person reads in a conversation on the page, or null while they follow its end. @param {string} threadId */
export const readingAt = (threadId) => (mounted.get(keyOf(threadId, false)) ?? mounted.get(keyOf(threadId, true)))?.()?.anchor.key ?? null;

/** A transcript is on the page: what gives its place. @param {string} threadId @param {boolean} inPanel @param {() => Place | null} keep */
export const placing = (threadId, inPanel, keep) => mounted.set(keyOf(threadId, inPanel), keep);

/** A transcript goes: its place is kept for the one this task mounts in its stead. @param {string} threadId @param {boolean} inPanel @param {Place | null} where */
export function placed(threadId, inPanel, where) {
  const key = keyOf(threadId, inPanel);
  mounted.delete(key);
  if (!where) return;
  kept.set(key, where);
  queueMicrotask(() => kept.delete(key));
}
