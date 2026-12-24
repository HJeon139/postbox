// The free disk space Postbox leaves untouched when it stores a person’s or an agent’s file (#870, #2219), so the event
// log and its other writes still have room: an upload (upload.mjs) and a review’s copy (review-copies.mjs) are held to it.

import { statfs as fsStatfs } from 'node:fs/promises';

/** That space, in bytes. */
export const DISK_RESERVE = 1024 ** 3;
/** How often free space is read again while a file is written, in bytes written. */
const RECHECK_BYTES = 16 * 1024 * 1024;

/** @typedef {(path: string) => Promise<{ bsize: number, bavail: number }>} Statfs */

/**
 * A check for writeDraft: throws refusal() when writing on would leave less than DISK_RESERVE free. Before the first
 * chunk, the whole size must fit; after it, what’s still to come, the next chunk included, since free space is read with
 * only what’s already written taken from it. With no size known, the next 16 MB.
 * @param {string} dir  a folder on the disk it’s written to @param {number} size  in bytes, or 0 when it isn’t known
 * @param {() => Error} refusal @param {Statfs} [statfs]
 * @param {() => number} [others]  what other files written to that disk at once still have to write, read at each check
 */
export function roomCheck(dir, size, refusal, statfs = fsStatfs, others = () => 0) {
  let checkedAt = Number.NEGATIVE_INFINITY;
  return async (/** @type {number} */ written) => {
    if (written - checkedAt < RECHECK_BYTES) return;
    checkedAt = written;
    const { bsize, bavail } = await statfs(dir);
    if (bsize * bavail - (size ? size - written : RECHECK_BYTES) - others() < DISK_RESERVE) throw refusal();
  };
}
