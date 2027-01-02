// What a folder takes on the disk, as `du -x` counts it, for the line in Settings that says how much Postbox uses
// (#2230; designs/architecture/disk.md, “How much Postbox uses”). Run in a worker (disk-use.mjs): it reads every entry
// with the synchronous calls, which a big worktree would make a long wait on the server’s own thread.

import { lstatSync, opendirSync, statSync } from 'node:fs';
import { join } from 'node:path';

/** @typedef {{ bytes: number, partial: boolean }} FolderSize */

/** What one entry takes: its blocks, or its size where the system gives none (Windows). @param {import('node:fs').Stats} st */
const taken = (st) => (Number.isFinite(st.blocks) ? st.blocks * 512 : st.size);

/**
 * The bytes a folder and everything in it take. The folder itself is followed if it’s a link, as `du -H` does, so a
 * data folder kept on another disk counts there. Inside it, it follows no link and stays on the folder’s own disk, so a
 * link or a mount to elsewhere counts as itself alone. A file with several names in it counts once. What it can’t read
 * is skipped, and the rest still counts. Past `until` it stops, with what it counted so far and `partial`.
 * @param {string} root @param {{ until?: number, now?: () => number }} [opts]
 * @returns {FolderSize}
 */
export function folderSize(root, { until = Number.POSITIVE_INFINITY, now = Date.now } = {}) {
  let top;
  try {
    top = statSync(root); // a data folder that is a link counts where it leads, as statfs of it does
  } catch {
    return { bytes: 0, partial: false }; // a data folder not made yet holds nothing
  }
  let bytes = taken(top);
  if (!top.isDirectory()) return { bytes, partial: false };
  /** The files seen with more than one name, by device and inode. */
  const linked = new Set();
  const folders = [root];
  while (folders.length) {
    if (now() >= until) return { bytes, partial: true };
    const dir = /** @type {string} */ (folders.pop());
    let d;
    try {
      d = opendirSync(dir);
    } catch {
      continue; // a folder it may not read, or one gone since it was listed: the rest still counts
    }
    try {
      for (let e = d.readSync(); e; e = d.readSync()) {
        let st;
        try {
          st = lstatSync(join(dir, e.name));
        } catch {
          continue; // gone since the folder was read, or not ours to see
        }
        if (st.nlink > 1 && !st.isDirectory()) {
          const key = `${st.dev}:${st.ino}`;
          if (linked.has(key)) continue;
          linked.add(key);
        }
        bytes += taken(st);
        if (st.isDirectory() && st.dev === top.dev) folders.push(join(dir, e.name));
      }
    } catch {
      // a folder that fails partway through counts what it read
    } finally {
      d.closeSync();
    }
  }
  return { bytes, partial: false };
}
