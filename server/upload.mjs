// The person’s upload of an attachment (POST /api/files). Moved from server/index.mjs.
//
// No fixed size limit beyond free disk space (#870, the person’s choice of 6 November 2026): the body streams into
// the blob store (Blobs.putStream), so memory stays at a chunk whatever the size. Only the page can upload, with its
// token, so the disk used is the person’s own files, or their team’s on a hosted Postbox. An upload that would leave
// less than DISK_RESERVE free is refused with that reason, before it’s written when the browser says its size, or as
// soon as the disk fills while it streams.

import { statfs as fsStatfs } from 'node:fs/promises';
import { httpError } from './helpers.mjs';
import { BODY_PROGRESS } from './http-server.mjs';
import { decodePath } from './served-files.mjs';
import { newId } from './store.mjs';
import { uploadName } from './upload-name.mjs';

/** The free disk space an upload leaves untouched, in bytes, so the event log and other writes still have room. */
export const DISK_RESERVE = 1024 ** 3;
/**
 * How far an upload must get in each window, or it’s cut off (#2022, BODY_PROGRESS): the server sets no whole-request
 * limit, so an upload takes as long as it needs while it moves, and one that stalls, or drips to hold a connection,
 * ends.
 */
export const UPLOAD_PROGRESS = BODY_PROGRESS;
/** How often free space is read again while an upload streams in, in bytes written. */
const RECHECK_BYTES = 16 * 1024 * 1024;

const NO_ROOM = () =>
  httpError(
    507,
    'There isn’t room on Postbox’s disk for this file: it keeps 1 GB free. Free some space, or ask whoever runs this Postbox to, then attach it again.',
  );

/**
 * POST /api/files: the person’s upload, streamed into the blob store, and its metadata emitted as a file.
 * @param {import('node:http').IncomingMessage} req
 * @param {{ blobs: import('./blobs.mjs').Blobs, store: any, statfs?: (path: string) => Promise<{ bsize: number, bavail: number }>,
 *   progress?: { ms: number, minBytes: number } }} ctx
 */
export async function upload(req, { blobs, store, statfs = fsStatfs, progress = UPLOAD_PROGRESS }) {
  const name = uploadName(decodePath(String(req.headers['x-filename'] ?? 'file')));
  const declared = Number(req.headers['content-length']) || 0;
  let checkedAt = -Infinity;
  // Before the first chunk, the whole declared size must fit; after it, what’s still to come, the next chunk included,
  // since free space is read with only what’s already written taken from it. With no declared size, the next 16 MB.
  let arrived = 0;
  const check = async (/** @type {number} */ written) => {
    arrived = written;
    if (written - checkedAt < RECHECK_BYTES) return;
    checkedAt = written;
    const { bsize, bavail } = await statfs(blobs.dir);
    if (bsize * bavail - (declared ? declared - written : RECHECK_BYTES) < DISK_RESERVE) throw NO_ROOM();
  };
  // A refusal must still reach the page: ending the loop destroys the request by default, and the browser, still
  // sending, never read the answer (a 413 on a 30 MB file left “uploading…” showing). So the loop leaves the request
  // open, and a refused one is read to its end and dropped. readable.iterator() is still marked experimental in
  // Node’s docs; tests/upload-stream.test.mjs fails if it ever destroys the request again, or stops reading it.
  const body = req.iterator?.({ destroyOnReturn: false }) ?? req;
  // Each window, the upload has moved on by at least minBytes, or the connection is closed.
  let stalled = false;
  let seen = 0;
  const watch = setInterval(() => {
    if (arrived - seen < progress.minBytes) {
      stalled = true;
      req.destroy();
    }
    seen = arrived;
  }, progress.ms);
  // Watched until the body has arrived, not until the blob is stored: a slow sync of a large file isn’t a stall.
  req.once?.('end', () => clearInterval(watch));
  const stored = blobs.putStream(body, { check }).finally(() => clearInterval(watch));
  const { sha256, size } = await stored.catch((e) => {
    req.resume?.();
    if (e?.code === 'ENOSPC') throw NO_ROOM();
    if (stalled) throw httpError(408, `The upload stalled: less than ${progress.minBytes / 1024} KB arrived in ${progress.ms / 1000} seconds.`);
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
  return { id, name, size, type: f.type, sha256 };
}
