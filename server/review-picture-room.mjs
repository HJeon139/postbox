// What a turn may carry of review pictures (#2581; designs/architecture/review-pictures.md, “Turns”): REVIEW_PICTURES,
// and on a host what its start can still carry beside the prompt and the person’s own files.

import { stat } from 'node:fs/promises';
import { REVIEW_PICTURES } from '../shared/limits.mjs';
import { REMOTE_LIMITS } from '../shared/remote-protocol.mjs';
import { formatMessage } from './adapters/guide.mjs';

/** What a host turn’s message line holds beside its pictures, past the prompt’s text: their captions, the line’s JSON. */
const LINE_MARGIN = 64 * 1024;

/**
 * What a turn may carry of pictures: REVIEW_PICTURES, and on a host what its start can still carry. Pictures that go as
 * parts of the message go in its one stdin file (REMOTE_LIMITS.fileBytes), as base64, beside the prompt; the others go
 * in the turn’s folder beside the person’s own files (server/remote/attachments.mjs).
 * @param {any} message @param {(a: any) => string | null} pathOf @param {{ remote: boolean, as: 'parts' | 'paths' | 'files' }} o  as: how the backend takes them (review-pictures.mjs, PicturesAs)
 */
export async function roomFor(message, pathOf, { remote, as }) {
  // Those the message has already, the person’s and then a review’s (message-pictures.mjs), take from both limits.
  const own = /** @type {{ size: number }[]} */ ([...(message?.attachedPictures ?? []), ...(message?.pictures?.given ?? [])]);
  const taken = own.reduce((n, p) => n + p.size, 0);
  const count = Math.max(0, REVIEW_PICTURES.count - own.length);
  const bytes = Math.max(0, REVIEW_PICTURES.bytes - taken);
  if (!remote) return { count, bytes };
  if (as === 'parts') {
    const text = Buffer.byteLength(JSON.stringify(formatMessage(message, pathOf))) + LINE_MARGIN;
    return { count, bytes: Math.max(0, Math.min(bytes, Math.floor(((REMOTE_LIMITS.fileBytes - text) * 3) / 4) - taken)) };
  }
  // Those an agent opened come after a review’s, in what’s left (remote/attachments.mjs).
  const first = (Array.isArray(message?.attachments) ? message.attachments : []).filter((/** @type {any} */ a) => !a?.opened);
  const files = first.map((/** @type {any} */ a) => pathOf(a)).filter(Boolean);
  const sizes = await Promise.all(
    files.map((f) =>
      stat(/** @type {string} */ (f)).then(
        (s) => s.size,
        () => 0,
      ),
    ),
  );
  const used = sizes.reduce((a, b) => a + b, 0);
  return {
    count: Math.max(0, Math.min(REVIEW_PICTURES.count, REMOTE_LIMITS.attachments - files.length)),
    bytes: Math.max(0, Math.min(REVIEW_PICTURES.bytes, REMOTE_LIMITS.attachmentsBytes - used)),
  };
}
