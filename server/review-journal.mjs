// A review’s journal on the disk (designs/architecture/review-threads.md, “The journal”): its lines read up to the size
// its item names, written there and synced, and read back by where they are. Nothing past that size was ever named, so
// a write goes over it and nothing cuts the file.
//
// Each line ends in z, the CRC-32 of the rest of it, started from its own offset. One that doesn’t match isn’t what was
// written there, though it may read as a line: two halves joined, or a whole one copied from elsewhere.

import { constants } from 'node:fs';
import { dirname } from 'node:path';
import { crc32 } from './crc32.mjs';
import { madeFolders, syncFolderSoon } from './review-folders.mjs';
import { writeAll } from './store-commit.mjs';

/** @typedef {import('./review-index.mjs').Span} Span */
/** @typedef {typeof import('node:fs/promises')} Io */

/** The most read before others get a turn. */
export const PIECE = 256 * 1024;
const NEWLINE = 10;

/** Never through a link, and never waiting on a pipe, as server/agent-files.mjs opens a file. */
const PLAIN = (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const NOT_A_FILE = 'it isn’t a file of its own';

/**
 * Opens a journal, if it’s a file of its own, and closes it once used. @template T @param {Io} io @param {string} path
 * @param {number} flags @param {(file: import('node:fs/promises').FileHandle, size: number) => Promise<T>} use @returns {Promise<T>}
 */
async function withFile(io, path, flags, use) {
  const file = await io.open(path, flags | PLAIN, 0o600).catch((e) => {
    throw ['ELOOP', 'EMLINK', 'EISDIR', 'ENXIO'].includes(e.code) ? new Error(NOT_A_FILE) : e;
  });
  try {
    const about = await file.stat();
    if (!about.isFile()) throw new Error(NOT_A_FILE);
    return await use(file, about.size);
  } finally {
    await file.close();
  }
}

/** What a person can do about a journal that failed. */
const NEXT = { read: 'Check its data folder, then try again.', write: 'Free some space, or check its data folder, then try again.' };
/** @param {'read' | 'write'} what @param {any} e */
const failed = (what, e) => new Error(`Postbox couldn’t ${what} this review’s comments (${e.code ?? e.message}). ${NEXT[what]}`, { cause: e });

/** The end of a line, after the rest of it: always as long. Its check starts from where the line does, so in any other place it’s another. @param {number} at @param {Buffer} rest */
const endOf = (at, rest) => `,"z":"${crc32(rest, at).toString(16).padStart(8, '0')}"}`;
const END = ',"z":"00000000"}'.length;

/** Lines as they’re written from a byte on, each with its check. @param {import('./review-index.mjs').Line[]} lines @param {number} at @returns {Buffer[]} */
export function journalRows(lines, at) {
  return lines.map((line) => {
    const rest = Buffer.from(JSON.stringify(line).slice(0, -1));
    const row = Buffer.concat([rest, Buffer.from(`${endOf(at, rest)}\n`)]);
    at += row.length;
    return row;
  });
}

/** A line’s value, or null when its bytes aren’t those written there. @param {Buffer} bytes  without its newline @param {number} at */
function lineOf(bytes, at) {
  const rest = bytes.subarray(0, -END);
  return bytes.subarray(-END).toString() === endOf(at, rest) ? JSON.parse(bytes.toString()) : null;
}

/**
 * Reads a journal’s lines up to size, a piece at a time, and gives each that is as it was written. Another is skipped:
 * the caller counts what it got. @param {Io} io @param {string} path @param {number} size
 * @param {(line: any, span: Span) => void} each
 * @returns {Promise<{ torn: boolean, missing: boolean }>}  whether it doesn’t end in a newline at size, and whether there’s none with lines that count
 */
export async function readJournal(io, path, size, each) {
  if (!size) return { torn: false, missing: true };
  try {
    return { torn: await withFile(io, path, constants.O_RDONLY, (file) => readTo(file, size, each)), missing: false };
  } catch (e) {
    if (e.code === 'ENOENT') return { torn: true, missing: true };
    throw failed('read', e);
  }
}

/** Reads an open journal’s lines, and says whether it doesn’t end in a newline at size. @param {import('node:fs/promises').FileHandle} file @param {number} size @param {(line: any, span: Span) => void} each */
async function readTo(file, size, each) {
  const lines = new Lines(each);
  let at = 0;
  let last = NEWLINE;
  while (at < size) {
    const { bytesRead, buffer } = await file.read(Buffer.allocUnsafe(Math.min(PIECE, size - at)), 0, null, at);
    if (!bytesRead) break;
    lines.take(buffer.subarray(0, bytesRead));
    at += bytesRead;
    last = buffer[bytesRead - 1];
  }
  lines.end(); // the last one may have lost only its newline
  return at < size || last !== NEWLINE;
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
    const line = whole && lineOf(bytes, this.start);
    if (line) this.each(line, { at: this.start, length: bytes.length });
  }
}

/**
 * Writes bytes at a place in the journal and syncs them. For one nothing was named in yet, it makes its folders, and
 * syncs every name down to it each time, since an earlier try may have made them and not synced them. Bytes that don’t
 * start with a newline follow what’s there, so if that was cut short since it was read, they’re refused.
 * @param {Io} io @param {string} path @param {Buffer} bytes @param {number} at @param {boolean} isNew
 */
export async function writeJournal(io, path, bytes, at, isNew) {
  try {
    const folder = dirname(path);
    const made = isNew ? madeFolders(folder) : [];
    await withFile(io, path, constants.O_RDWR | (isNew ? constants.O_CREAT : 0), async (file, size) => {
      if (size < at && bytes[0] !== NEWLINE) throw new Error('it was cut short while Postbox ran');
      // The file has its name once it’s open, so its folders sync beside it, not after: a slow disk holds the answer for
      // one sync, not one each. Every one ends before the event that names the bytes, off the server’s thread (#2602).
      const names = isNew ? [...new Set([...made, dirname(folder), dirname(dirname(folder)), folder])] : [];
      await allEnded([writeAll(file, bytes, 'A review’s journal', at).then(() => file.sync()), ...names.map(syncFolderSoon)]);
    });
  } catch (e) {
    throw failed('write', e);
  }
}

/**
 * Waits for every one to end, then throws the first failure, so none is still under way when the change is refused and
 * the next one starts. @param {Promise<unknown>[]} all
 */
async function allEnded(all) {
  const failure = (await Promise.allSettled(all)).find((r) => r.status === 'rejected');
  if (failure) throw failure.reason;
}

/** Reads these lines back, in the order asked. @param {Io} io @param {string} path @param {Span[]} spans @returns {Promise<any[]>} */
export async function readSpans(io, path, spans) {
  if (!spans.length) return [];
  try {
    return await withFile(io, path, constants.O_RDONLY, (file) =>
      Promise.all(
        spans.map(async ({ at, length }) => {
          const { buffer } = await file.read(Buffer.alloc(length), 0, length, at);
          const line = lineOf(buffer, at);
          if (!line) throw new Error('a line isn’t what was written');
          return line;
        }),
      ),
    );
  } catch (e) {
    throw failed('read', e);
  }
}
