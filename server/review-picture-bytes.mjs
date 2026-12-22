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
  return isPicture(bytes, p) ? bytes : null;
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
    return isPicture(bytes, p) ? bytes : null;
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
