// Where the person was reading in each transcript, kept while its view is rebuilt around it (opening or closing the
// pane), so a rebuild doesn’t move them.

/** @typedef {{ anchor: { key: string, at: number }, unseen: number }} Place  a message, and where it was in the window */

/** @type {Map<string, Place>} */
const kept = new Map();
const keyOf = (/** @type {string} */ threadId, /** @type {boolean} */ inPanel) => `${inPanel}:${threadId}`;

/** Where a transcript about to mount was, if it’s rebuilt. @param {string} threadId @param {boolean} inPanel */
export const placeOf = (threadId, inPanel) => kept.get(keyOf(threadId, inPanel));

/** A transcript goes: its place is kept for the one this task mounts in its stead. @param {string} threadId @param {boolean} inPanel @param {Place | null} where */
export function placed(threadId, inPanel, where) {
  if (!where) return;
  const key = keyOf(threadId, inPanel);
  kept.set(key, where);
  queueMicrotask(() => kept.delete(key));
}
