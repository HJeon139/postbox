// A disk in memory for the review store’s tests (row 5.1 of designs/review-cases.md): the calls of node:fs/promises the
// store and a journal make, with a power cut that keeps what was synced and a torn part of the rest, and a write or a
// sync that fails. Each call takes a few turns of the event loop, from the room’s seed, so changes cross each other
// the same way at every run.

import { constants } from 'node:fs';
import { basename, dirname } from 'node:path';

/** @typedef {{ bytes: Buffer, synced: Buffer, writes: { at: number, bytes: Buffer }[] }} File  writes: those since the last sync */
/** @typedef {{ on: 'log' | 'journal', op: 'write' | 'sync', landed: 'none' | 'half' | 'all' }} Fault */

const error = (/** @type {string} */ code) => Object.assign(new Error(code), { code });
export const turn = () => new Promise((resolve) => setImmediate(resolve));

/** Bytes put over a file’s, with zeros in any gap. @param {Buffer} file @param {number} at @param {Buffer} bytes */
function over(file, at, bytes) {
  const out = Buffer.alloc(Math.max(file.length, at + bytes.length));
  file.copy(out);
  bytes.copy(out, at);
  return out;
}

export class Disk {
  /** @type {Map<string, File>} */
  files = new Map();
  /** The next call of its kind on its file fails. @type {Fault | null} */
  fault = null;

  /** @param {(m: number) => number} draw */
  constructor(draw) {
    this.draw = draw;
  }

  /** What’s on the disk after the power is cut now. */
  cut() {
    const after = new Disk(this.draw);
    for (const [path, { synced, writes }] of this.files) {
      if (basename(path) === 'store.lock') continue; // its process is gone
      let bytes = synced;
      for (const write of writes) {
        const part = this.draw(4);
        const half = this.draw(write.bytes.length + 1);
        // A log’s appends reach the disk in order, so what’s kept of it has no hole.
        if (part === 0 && isLog(path)) break;
        if (part === 1) bytes = over(bytes, write.at, write.bytes.subarray(0, half));
        if (part === 1 && isLog(path)) break;
        if (part === 2 && !isLog(path)) bytes = over(bytes, write.at + half, write.bytes.subarray(half));
        else if (part >= 2) bytes = over(bytes, write.at, write.bytes);
      }
      after.files.set(path, { bytes, synced: bytes, writes: [] });
    }
    return after;
  }

  /** @param {string} path @param {'write' | 'sync'} op */
  #fails(path, op) {
    const { fault } = this;
    if (!fault || fault.op !== op || fault.on !== (isLog(path) ? 'log' : 'journal') || !/events-|\.jsonl$/.test(path)) return null;
    this.fault = null;
    return fault.landed;
  }

  async #wait() {
    for (let n = this.draw(3); n > 0; n--) await turn();
  }

  /** @param {string} path */
  #file(path) {
    const file = this.files.get(path);
    if (!file) throw error('ENOENT');
    return file;
  }

  /** @param {string} path @param {string | number} flags */
  open = async (path, flags) => {
    await this.#wait();
    const creates = flags === 'a' || (typeof flags === 'number' && flags & constants.O_CREAT);
    if (flags === 'w' || (creates && !this.files.has(path))) this.files.set(path, { bytes: Buffer.alloc(0), synced: Buffer.alloc(0), writes: [] });
    const isFolder = (await this.readdir(path)).length > 0;
    if (!isFolder) this.#file(path);
    return this.#handle(path, flags === 'a');
  };

  /** @param {string} path @param {boolean} appends */
  #handle(path, appends) {
    let at = 0;
    const write = (/** @type {File} */ file, /** @type {Buffer} */ bytes, /** @type {number} */ to) => {
      file.writes.push({ at: to, bytes });
      file.bytes = over(file.bytes, to, bytes);
    };
    return {
      read: async (/** @type {Buffer} */ buffer, off = 0, length = null, /** @type {number | null} */ from = null) => {
        await this.#wait();
        const start = from ?? at;
        const bytesRead = this.#file(path).bytes.copy(buffer, off, start, start + (length ?? buffer.length - off));
        if (from === null) at += bytesRead;
        return { bytesRead, buffer };
      },
      write: async (/** @type {Buffer} */ buffer, off = 0, length = buffer.length - off, /** @type {number | null} */ to = null) => {
        const landed = this.#fails(path, 'write');
        await this.#wait();
        const file = this.#file(path);
        const bytes = Buffer.from(buffer.subarray(off, off + length));
        const start = appends ? file.bytes.length : (to ?? at);
        if (landed === 'none') throw error('ENOSPC');
        write(file, landed === 'half' ? bytes.subarray(0, length >> 1) : bytes, start);
        if (landed) throw error('EIO');
        if (to === null) at = start + length;
        return { bytesWritten: length, buffer };
      },
      writeFile: async (/** @type {string} */ text) => write(this.#file(path), Buffer.from(text), at),
      sync: async () => {
        const landed = this.#fails(path, 'sync');
        await this.#wait();
        if (landed) throw error('EIO');
        const file = this.files.get(path);
        if (file) Object.assign(file, { synced: file.bytes, writes: [] });
      },
      stat: async () => ({ size: this.#file(path).bytes.length, isFile: () => true }),
      close: async () => {},
    };
  }

  readFile = async (/** @type {string} */ path, /** @type {any} */ encoding) => {
    const { bytes } = this.#file(path);
    return encoding ? bytes.toString() : Buffer.from(bytes);
  };
  writeFile = async (/** @type {string} */ path, /** @type {string | Buffer} */ data) => {
    const bytes = Buffer.from(data);
    this.files.set(path, { bytes, synced: bytes, writes: [] });
  };
  readdir = async (/** @type {string} */ path) => [...this.files.keys()].filter((p) => dirname(p) === path).map((p) => basename(p));
  mkdir = async () => undefined;
  stat = async (/** @type {string} */ path) => ({ size: this.#file(path).bytes.length, mtimeMs: 0 });
  link = async (/** @type {string} */ from, /** @type {string} */ to) => {
    if (this.files.has(to)) throw error('EEXIST');
    this.files.set(to, this.#file(from));
  };
  rename = async (/** @type {string} */ from, /** @type {string} */ to) => {
    this.files.set(to, this.#file(from));
    this.files.delete(from);
  };
  rm = async (/** @type {string} */ path) => void this.files.delete(path);
  truncate = async (/** @type {string} */ path, /** @type {number} */ size) => {
    const bytes = this.#file(path).bytes.subarray(0, size);
    this.files.set(path, { bytes, synced: bytes, writes: [] });
  };
}

const isLog = (/** @type {string} */ path) => !path.includes('/reviews/');
