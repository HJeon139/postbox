// A draft that left its composer and didn’t go (#2102) comes back to it: the composer clears with the press, so a
// refusal has to return what was sent. It goes ahead of whatever was typed since, so neither is lost.

import { client } from './client.mjs';
import { draftAttachments } from './draft-attachments.mjs';
import { asItIsNow } from './uploads-going.mjs';

/** Where a thread’s draft text is kept, as its composer keeps it (thread.mjs, mountComposer). @param {string} threadId */
export const draftKey = (threadId) => `pb-draft-${threadId}`;

/** A draft with `text` ahead of what it holds. @param {string} text @param {string} since */
export const ahead = (text, since) => (since.trim() ? `${text}\n${since}` : text);

/**
 * Puts a message back in its thread’s draft, with its files. The thread’s composer, when one is mounted, takes the text
 * (it hears `draft`); otherwise it’s kept where the composer reads it when it mounts.
 * @param {string} threadId @param {string} text @param {import('./draft-attachments.mjs').DraftAttachment[]} [attachments]
 * @returns {string[]} the names of the files that couldn’t come back: their uploads ended without them
 */
export function putBack(threadId, text, attachments = []) {
  const files = draftAttachments(threadId);
  // A file still uploading comes back as its upload is now, so its chip goes on with it (#2064).
  const now = attachments.map(asItIsNow);
  for (const a of now) if (a) files.add(a);
  const gone = attachments.filter((_, i) => !now[i]).map((a) => /** @type {any} */ (a).name);
  const change = { type: 'draft', data: { threadId, text, taken: false } };
  client.emit(change);
  if (change.data.taken) return gone;
  try {
    localStorage.setItem(draftKey(threadId), ahead(text, localStorage.getItem(draftKey(threadId)) ?? ''));
  } catch {
    // No storage, and no composer on the page for it: the toast that said it didn’t send is all there is.
  }
  return gone;
}
