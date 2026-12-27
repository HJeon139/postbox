// A conversation or room deleted from this page (the review of #2834, #2808). The stream may bring its removal before
// the delete’s answer, so a form open on it asks here whether the delete is this page’s own before saying it was
// deleted elsewhere.

import { api, S } from './client.mjs';
import { heard } from './go-when-there.mjs';

/** This page’s deletes, by conversation or room. A refused one is dropped; ids aren’t used again. @type {Map<string, Promise<void>>} */
const deletes = new Map();

/** This page’s delete of that conversation or room, if it made one and it wasn’t refused. @param {string} threadId */
export const deleteFromHere = (threadId) => deletes.get(threadId);

/**
 * Deletes it. An answer lost on the way may follow a delete the server made: once the page hears it’s gone, it’s
 * deleted. A refusal, or a lost answer with it still there, rejects. @param {string} threadId @returns {Promise<void>}
 */
export function deleteThread(threadId) {
  const going = api(`/api/threads/${threadId}`, null, 'DELETE').then(
    () => undefined,
    async (/** @type {any} */ e) => {
      if (e?.offline) await heard(() => !S().threads[threadId]);
      if (!e?.offline || S().threads[threadId]) {
        deletes.delete(threadId);
        throw e;
      }
    },
  );
  deletes.set(threadId, going);
  return going;
}
