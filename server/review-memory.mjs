// The files a store kept in memory has for its reviews’ journals: what server/review-journal.mjs asks of a file, over a
// buffer. Such a store has no data folder, so nothing here is ever on a disk, and a write makes the file.

import { constants } from 'node:fs';

/** The one journal open, as a handle. @param {Map<string, Buffer>} files @param {string} path */
const handle = (files, path) => ({
  stat: async () => ({ isFile: () => true, size: files.get(path)?.length ?? 0 }),
  /** @param {Buffer} buffer @param {number} _off @param {number | null} _length @param {number} at */
  read: async (buffer, _off, _length, at) => ({ bytesRead: files.get(path)?.copy(buffer, 0, at) ?? 0, buffer }),
  /** @param {Buffer} bytes @param {number} off @param {number} length @param {number} at */
  write: async (bytes, off, length, at) => {
    const was = files.get(path) ?? Buffer.alloc(0);
    const now = Buffer.alloc(Math.max(was.length, at + length));
    was.copy(now);
    bytes.copy(now, at, off, off + length);
    files.set(path, now);
    return { bytesWritten: length };
  },
  sync: async () => {},
  close: async () => {},
});

/** @returns {{ files: Map<string, Buffer>, io: any }} */
export function memoryFiles() {
  /** @type {Map<string, Buffer>} */
  const files = new Map();
  const open = async (/** @type {string} */ path, /** @type {number} */ flags) => {
    if (!files.has(path) && !(flags & constants.O_RDWR)) throw Object.assign(new Error('no such file'), { code: 'ENOENT' });
    return handle(files, path);
  };
  return { files, io: { open } };
}
