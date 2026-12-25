// The bytes of a review’s pictures as every reader takes them (#2581, server/review-picture-files.mjs): from the file as
// it was opened, never through a link, of the size and hash the review recorded, and of the copy it was checked as.

import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { open } from 'node:fs/promises';

/** @typedef {import('./review-picture-files.mjs').Copy} Copy */

/** Opened as the file itself, never through a link, and without waiting on a FIFO (as agent-files.mjs opens one). */
export const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/** Whether bytes are the picture’s: its size and its hash, as the review recorded them. @param {Buffer} bytes @param {{ size: number, sha256?: string }} p */
const isPicture = (bytes, p) => bytes.length === p.size && Boolean(p.sha256) && createHash('sha256').update(bytes).digest('hex') === p.sha256;

/**
 * A picture’s bytes, read from the file as it was opened: a regular file, not a link, of the picture’s size and hash,
 * as the review recorded them, and never more than one byte past that size, so a file that grew is never read whole.
 * Null for anything else, so a file swapped or redirected since never goes out. Every reader of a picture’s bytes reads
 * them this way: a turn’s copy, a read’s images, Claude’s parts (verifiedSync) and a host turn’s files.
 * @param {string} path @param {{ size: number, sha256?: string, copy?: Copy }} p @returns {Promise<Buffer | null>}
 */
export async function verifiedBytes(path, p) {
  const h = await open(path, OPEN_FLAGS).catch(() => null);
  if (!h) return null;
  try {
    return await bytesOf(h, await h.stat(), p);
  } finally {
    await h.close();
  }
}

/**
 * The files whose bytes were checked as a picture’s, by device, inode, size, modification and change time, each with
 * the hash it was checked as, newest last: a file checked once isn’t read and hashed again on every turn start and read
 * while none of those changed (#2581 round 12). The change time is in the key as no one can set it back (utimes sets
 * only the access and modification times), so any write to the file since gives it another key. At most CHECKED_MAX,
 * the oldest going first. @type {Map<string, string>}
 */
const checked = new Map();
const CHECKED_MAX = 256;

/** A file’s key in checked. @param {import('node:fs').Stats} s */
const checkKey = (s) => `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;

/**
 * How long before a check a file must have last changed for the check to be kept. A file’s times come from a clock that
 * moves in ticks of a few milliseconds, so a write within the tick of its check can leave every field of its key as it
 * was, as git’s index calls an entry “racy”. A file changed more recently than this is read again at its next check.
 */
const SETTLED_MS = 50;

/**
 * Notes that a file, as it was before its bytes were read (s), had the picture’s bytes, unless it changed too recently
 * to tell a later write by its times (SETTLED_MS). @param {import('node:fs').Stats} s @param {string} sha256
 */
function noteChecked(s, sha256) {
  if (Date.now() - s.ctimeMs < SETTLED_MS) return;
  const key = checkKey(s);
  checked.delete(key);
  checked.set(key, sha256);
  if (checked.size > CHECKED_MAX) checked.delete(/** @type {string} */ (checked.keys().next().value));
}

/**
 * Whether an opened file (h, as it is now, s) has the picture’s bytes, read and hashed only if this file wasn’t checked
 * as them before (checked): for a reader that needs the check and not the bytes, as a found typed copy and a read that
 * gives paths do. A reader that sends the bytes reads them (bytesOf). @param {import('node:fs/promises').FileHandle} h
 * @param {import('node:fs').Stats} s @param {{ size: number, sha256?: string, copy?: Copy }} p
 */
export async function hasBytes(h, s, p) {
  if (!s.isFile() || s.size !== p.size || !sameFile(s, p) || !p.sha256) return false;
  if (checked.get(checkKey(s)) === p.sha256) return true;
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of chunksOf(h, p.size)) {
    hash.update(chunk);
    size += chunk.length;
  }
  if (size !== p.size || hash.digest('hex') !== p.sha256) return false;
  noteChecked(s, p.sha256);
  return true;
}

/** How much of a file a check or a copy reads at a time: its memory, whatever the file’s size (#2581 round 13). */
export const CHUNK = 256 * 1024;

/**
 * An opened file’s bytes in chunks of at most CHUNK, from its start, never more than one byte past `size`, so a file
 * that grew is never read whole. @param {import('node:fs/promises').FileHandle} h @param {number} size
 * @returns {AsyncGenerator<Buffer>}
 */
export async function* chunksOf(h, size) {
  for (let at = 0; at <= size; ) {
    const buf = Buffer.allocUnsafe(Math.min(CHUNK, size + 1 - at));
    const { bytesRead } = await h.read(buf, 0, buf.length, at);
    if (!bytesRead) return;
    at += bytesRead;
    yield buf.subarray(0, bytesRead);
  }
}

/** hasBytes at a path, opened as verifiedBytes opens one. @param {string} path @param {{ size: number, sha256?: string, copy?: Copy }} p */
export async function verifiedFile(path, p) {
  const h = await open(path, OPEN_FLAGS).catch(() => null);
  if (!h) return false;
  try {
    return await hasBytes(h, await h.stat(), p);
  } finally {
    await h.close();
  }
}

/** Whether an opened file is the one a copy was checked as, when it was. @param {import('node:fs').Stats} s @param {{ copy?: Copy }} p */
const sameFile = (s, p) => !p.copy || (s.dev === p.copy.dev && s.ino === p.copy.ino);

/**
 * The picture’s bytes from an opened file (verifiedBytes, sameCopy), as it is now (s): null unless it’s a regular
 * file, the copy it was checked as, and of the picture’s size and hash. @param {import('node:fs/promises').FileHandle} h
 * @param {import('node:fs').Stats} s @param {{ size: number, sha256?: string, copy?: Copy }} p
 */
export async function bytesOf(h, s, p) {
  if (!s.isFile() || s.size !== p.size || !sameFile(s, p)) return null;
  const buf = Buffer.alloc(p.size + 1);
  let n = 0;
  while (n < buf.length) {
    const { bytesRead } = await h.read(buf, n, buf.length - n, n);
    if (!bytesRead) break;
    n += bytesRead;
  }
  const bytes = buf.subarray(0, n);
  if (!isPicture(bytes, p)) return null;
  noteChecked(s, /** @type {string} */ (p.sha256));
  return bytes;
}

/** verifiedBytes, for a reader that can’t wait (claude-stdin.mjs’s one stream-json line). @param {string} path @param {{ size: number, sha256?: string, copy?: Copy }} p @returns {Buffer | null} */
export function verifiedSync(path, p) {
  let fd;
  try {
    fd = openSync(path, OPEN_FLAGS);
  } catch {
    return null;
  }
  try {
    const s = fstatSync(fd);
    if (!s.isFile() || s.size !== p.size || !sameFile(s, p)) return null;
    const buf = Buffer.alloc(p.size + 1);
    let n = 0;
    while (n < buf.length) {
      const read = readSync(fd, buf, n, buf.length - n, n);
      if (!read) break;
      n += read;
    }
    const bytes = buf.subarray(0, n);
    if (!isPicture(bytes, p)) return null;
    noteChecked(s, /** @type {string} */ (p.sha256));
    return bytes;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
