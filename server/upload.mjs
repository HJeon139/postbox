// The person’s upload of an attachment (POST /api/files). Moved from server/index.mjs.
//
// No fixed size limit beyond free disk space (#870, the person’s choice of 6 November 2026): the body streams into
// the blob store (Blobs.putStream), so memory stays at a chunk whatever the size. Only the page can upload, with its
// token, so the disk used is the person’s own files, or their team’s on a hosted Postbox. An upload that would leave
// less than DISK_RESERVE free is refused with that reason, before it’s written when the browser says its size, or as
// soon as the disk fills while it streams.

import { roomCheck } from './disk-room.mjs';
import { httpError } from './helpers.mjs';
import { decodePath } from './served-files.mjs';
import { newId } from './store.mjs';
import { uploadName } from './upload-name.mjs';

const NO_ROOM = () =>
  httpError(
    507,
    'There isn’t room on Postbox’s disk for this file: it keeps 1 GB free. Free some space, or ask whoever runs this Postbox to, then attach it again.',
  );

const NOT_STORED = 'Postbox couldn’t store the file. Attach the file again.';

/**
 * POST /api/files: the person’s upload, streamed into the blob store, and its metadata emitted as a file.
 * It takes as long as it needs while it moves: httpServer closes one whose body stops moving (BODY_PROGRESS, #2022).
 * One sent with an `x-upload-id` may be named by a message sent before it ends (#2064): `uploads` is told when it begins
 * and how it ends, which settles it there.
 * @param {import('node:http').IncomingMessage} req
 * @param {{ blobs: import('./blobs.mjs').Blobs, store: any, statfs?: import('./disk-room.mjs').Statfs,
 *   uploads?: import('./arriving-uploads.mjs').ArrivingUploads, by?: string }} ctx  by: whose request it is
 */
export async function upload(req, { blobs, store, statfs, uploads, by }) {
  // One whose id isn’t its own to settle is stored as any upload is, and changes no message.
  const id = String(req.headers['x-upload-id'] ?? '');
  const named = uploads?.begin(id, by) ? uploads : undefined;
  try {
    const f = await stored(req, { blobs, store, statfs });
    // Its record can’t be read while a commit it came behind is under way, and an agent woken then starts without the
    // file (#2064). If it can’t be saved, Retry settles it.
    if (named) await store.flush().catch(() => {});
    named?.landed(id, f);
    return { id: f.id, name: f.name, size: f.size, type: f.type, sha256: f.sha256 };
  } catch (e) {
    // A refusal’s words are for the person; any other error’s are the server’s own, which the route logs.
    named?.failed(id, /** @type {any} */ (e).userMessage ?? NOT_STORED);
    throw e;
  }
}

/**
 * The upload’s body, streamed into the blob store, and its record emitted as a file.
 * @param {import('node:http').IncomingMessage} req
 * @param {{ blobs: import('./blobs.mjs').Blobs, store: any, statfs?: import('./disk-room.mjs').Statfs }} ctx
 */
async function stored(req, { blobs, store, statfs }) {
  const name = uploadName(decodePath(String(req.headers['x-filename'] ?? 'file')));
  const declared = Number(req.headers['content-length']) || 0;
  const check = roomCheck(blobs.dir, declared, NO_ROOM, statfs);
  // A refusal must still reach the page: ending the loop destroys the request by default, and the browser, still
  // sending, never read the answer (a 413 on a 30 MB file left “uploading…” showing). So the loop leaves the request
  // open, and a refused one is read to its end and dropped. readable.iterator() is still marked experimental in
  // Node’s docs; tests/upload-stream.test.mjs fails if it ever destroys the request again, or stops reading it.
  const body = req.iterator?.({ destroyOnReturn: false }) ?? req;
  const { sha256, size } = await blobs.putStream(body, { check }).catch((e) => {
    req.resume?.();
    if (e?.code === 'ENOSPC') throw NO_ROOM();
    // A browser that stops sending (the tab closed, the upload canceled) isn’t the server’s fault, so it isn’t logged.
    // A refusal of Postbox’s own (a 507) keeps its status, even if the browser left too.
    if (!e?.status && (req.aborted || (req.destroyed && !req.readableEnded)))
      throw httpError(400, 'The upload stopped before the whole file arrived. Attach it again.');
    throw e;
  });
  const id = newId('fi');
  const f = {
    id,
    name,
    size,
    type: String(req.headers['content-type'] ?? 'application/octet-stream')
      .split(';')[0]
      .trim()
      .slice(0, 100),
    sha256,
    at: Date.now(),
  };
  store.emit('file', f);
  return f;
}
