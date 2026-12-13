// A stream’s bytes written to a new file whole, or not at all (#870, #2219): each chunk is hashed as it’s written, and the
// file is synced, so memory stays at a chunk whatever the size, and any failure removes it. The blob store’s uploads
// (blobs.mjs) and a review’s copies (review-copies.mjs) are both written so, then renamed into place by their owners.

import { createHash } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import { writeAll } from './store-commit.mjs';

/**
 * Writes a new file, the owner’s alone (0600), and gives its hash and size. check(written) runs before each chunk is
 * written, with the bytes already on disk, since free space still counts the chunk about to be written, and throws to
 * refuse it. @param {string} path  a file that isn’t there yet @param {AsyncIterable<Buffer>} source
 * @param {{ check?: (written: number) => Promise<void> | void, what?: string, open?: typeof open }} [opts]
 *   what: how a write cut short names it; open: for tests
 */
export async function writeDraft(path, source, { check = () => {}, what = 'The file', open: openFile = open } = {}) {
  const hash = createHash('sha256');
  let size = 0;
  try {
    const fh = await openFile(path, 'wx', 0o600);
    try {
      for await (const chunk of source) {
        await check(size);
        hash.update(chunk);
        await writeAll(fh, chunk, what);
        size += chunk.length;
      }
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch (e) {
    await unlink(path).catch(() => {});
    throw e;
  }
  return { sha256: hash.digest('hex'), size };
}
