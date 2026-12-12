// A review’s journal on the disk (designs/architecture/review-threads.md, “The journal”): its lines read up to the size
// its item names, written there and synced, and read back by where they are. Nothing past that size was ever named, so
// a write goes over it and nothing cuts the file.

import { constants } from 'node:fs';
import { dirname } from 'node:path';
import { madeFolder, syncFolder } from './review-folders.mjs';
import { writeAll } from './store-commit.mjs';

/** @typedef {import('./review-index.mjs').Span} Span */
/** @typedef {typeof import('node:fs/promises')} Io */

/** The most read before others get a turn. */
export const PIECE = 256 * 1024;
const NEWLINE = 10;

/**
 * Reads a journal’s lines up to size, a piece at a time, and gives each that’s JSON. One that isn’t is skipped: the
 * caller counts what it got. @param {Io} io @param {string} path @param {number} size
 * @param {(line: any, span: Span) => void} each
 * @returns {Promise<{ torn: boolean, missing: boolean }>}  whether it doesn’t end in a newline at size, and whether there’s no file
 */
export async function readJournal(io, path, size, each) {
  const file = await io.open(path, 'r').catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
  if (!file) return { torn: size > 0, missing: true };
  const lines = new Lines(each);
  let at = 0;
  let last = NEWLINE;
  try {
    while (at < size) {
      const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(PIECE, size - at)), 0, null, at);
      if (!bytesRead) break;
      lines.take(buffer.subarray(0, bytesRead));
      at += bytesRead;
      last = buffer[bytesRead - 1];
    }
  } finally {
    await file.close();
  }
  lines.end(); // the last one may have lost only its newline
  return { torn: at < size || last !== NEWLINE, missing: false };
}

/**
 * Makes lines of a file’s pieces. Where a journal was cut short, the bytes up to where the next write went read as zeros:
 * they’re dropped from a line’s end, so a line that lost only its newline is whole and a long gap isn’t held in memory.
 * A line with words after such a gap is two halves, and isn’t read.
 */
class Lines {
  /** @param {(line: any, span: Span) => void} each */
  constructor(each) {
    this.each = each;
    this.start = 0; // where this line starts in the file, and how much of it was read
    this.seen = 0;
    this.#fresh();
  }

  #fresh() {
    /** @type {Buffer[]} */
    this.parts = [];
    this.gap = false;
    this.broken = false;
  }

  /** @param {Buffer} piece */
  take(piece) {
    let from = 0;
    for (let end = piece.indexOf(NEWLINE); end >= 0; end = piece.indexOf(NEWLINE, from)) {
      this.#hold(piece.subarray(from, end));
      this.end();
      this.start += this.seen + 1;
      this.seen = 0;
      from = end + 1;
    }
    this.#hold(piece.subarray(from));
  }

  /** @param {Buffer} part */
  #hold(part) {
    this.seen += part.length;
    let end = part.length;
    while (end && part[end - 1] === 0) end--;
    if (end) {
      this.broken ||= this.gap;
      this.parts.push(part.subarray(0, end));
    }
    this.gap ||= end < part.length;
  }

  /** Gives the line held, if it’s whole. */
  end() {
    const bytes = this.parts.length === 1 ? this.parts[0] : Buffer.concat(this.parts);
    const whole = bytes.length > 0 && !this.broken;
    this.#fresh();
    if (!whole) return;
    try {
      this.each(JSON.parse(bytes.toString()), { at: this.start, length: bytes.length });
    } catch {
      // A damaged line, or JSON that isn’t a journal’s: not read, so it’s counted as lost.
    }
  }
}

/**
 * Writes lines at a place in the journal and syncs them, and for one nothing was named in yet, its folders and its name
 * in them. @param {Io} io @param {string} path @param {Buffer} bytes @param {number} at @param {boolean} isNew
 */
export async function writeJournal(io, path, bytes, at, isNew) {
  if (isNew) madeFolder(dirname(path));
  const file = await io.open(path, isNew ? constants.O_RDWR | constants.O_CREAT : 'r+', 0o600);
  try {
    await writeAll(file, bytes, 'A review’s journal', at);
    await file.sync();
  } finally {
    await file.close();
  }
  if (isNew) syncFolder(dirname(path));
}

/** Reads these lines back, in the order asked. @param {Io} io @param {string} path @param {Span[]} spans @returns {Promise<any[]>} */
export async function readSpans(io, path, spans) {
  if (!spans.length) return [];
  const file = await io.open(path, 'r');
  try {
    return await Promise.all(
      spans.map(async ({ at, length }) => {
        const { buffer } = await file.read(Buffer.alloc(length), 0, length, at);
        return JSON.parse(buffer.toString());
      }),
    );
  } finally {
    await file.close();
  }
}
