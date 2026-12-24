// The daemon’s end of a file that moves a chunk at a time (shared/remote-protocol-transfer.mjs, #2592). Each transfer is
// two files under ~/.postbox-remote/transfers: `<transfer>`, its bytes, and `<transfer>.json`, its record: which way it
// goes (`in` from Postbox, `out` to it), its size, its SHA-256, whether it’s whole, and when it began. A transfer is
// found by its id alone, so Postbox can read only a file the daemon recorded to send, and write only a file of its own.
// One older than logRetention goes at the next transfer that begins.

import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fsp } from 'node:fs';
import { DIR_MODE, FILE_MODE } from '../../../shared/remote-protocol.mjs';
import { base64Bytes, CHUNK_BYTES, TRANSFER_RE } from '../../../shared/remote-protocol-transfer.mjs';
import { readJson } from './cleanup-files.mjs';
import { send } from './daemon-reply.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */
/** @typedef {{ way: 'in' | 'out', size: number, sha256?: string, whole: boolean, at: number }} Kept  sha256: an out file’s, or an in file’s once it’s whole */

/** What a transfer from Postbox leaves free on the host’s disk, as Postbox keeps on its own (DISK_RESERVE, server/upload.mjs). */
export const RESERVE_BYTES = 1024 ** 3;

/**
 * The hash of each transfer from Postbox, kept as its chunks are written, by daemon: so the last chunk is checked
 * without reading the file again (the design’s first security rule). `at` is where it has hashed to.
 * @type {WeakMap<object, Map<string, { at: number, hash: import('node:crypto').Hash }>>}
 */
const hashing = new WeakMap();

/** @param {Daemon} d */
const hashesOf = (d) => {
  let m = hashing.get(d);
  if (!m) hashing.set(d, (m = new Map()));
  return m;
};

/** @param {string} dir @param {string} transfer */
const bytesOf = (dir, transfer) => `${dir}/${transfer}`;
/** @param {string} dir @param {string} transfer */
const recordOf = (dir, transfer) => `${dir}/${transfer}.json`;

/** @param {Daemon} d @param {string} dir @param {string} transfer @returns {Promise<Kept | undefined>} */
const readRecord = (d, dir, transfer) => readJson(d, recordOf(dir, transfer));

/** Writes a record whole or not at all, through a file of its own that’s renamed over it. @param {string} dir @param {string} transfer @param {Kept} rec */
async function writeRecord(dir, transfer, rec) {
  const tmp = `${recordOf(dir, transfer)}.${randomUUID()}.tmp`;
  await fsp.writeFile(tmp, JSON.stringify(rec), { mode: FILE_MODE, flag: 'wx' });
  await fsp.rename(tmp, recordOf(dir, transfer));
}

/** @param {string} dir @param {string} transfer */
async function drop(dir, transfer) {
  await fsp.rm(bytesOf(dir, transfer), { force: true });
  await fsp.rm(recordOf(dir, transfer), { force: true });
}

/** How many bytes of a transfer are written, or 0. @param {string} dir @param {string} transfer */
async function held(dir, transfer) {
  const st = await fsp.lstat(bytesOf(dir, transfer)).catch(() => null);
  return st?.isFile() ? st.size : 0;
}

/** When a file was last written, or 0 when it isn’t there. @param {string} path */
const changedAt = async (path) => (await fsp.lstat(path).catch(() => null))?.mtimeMs ?? 0;

/**
 * Deletes what’s been still for longer than `retention`: a transfer by the later of its start and its last chunk, and
 * anything else in the folder by when it was written, such as bytes whose record never came or a file half written.
 * @param {Daemon} d @param {string} dir @param {number} retention @param {number} now
 */
async function sweep(d, dir, retention, now) {
  const names = await fsp.readdir(dir).catch(() => /** @type {string[]} */ ([]));
  for (const name of names) {
    const transfer = name.replace(/\.json$/, '');
    const own = TRANSFER_RE.test(transfer) && names.includes(transfer) && names.includes(`${transfer}.json`);
    if (own && name === transfer) continue; // its record says, below
    const rec = own ? await readRecord(d, dir, transfer) : undefined;
    const at = Math.max(rec?.at ?? 0, await changedAt(`${dir}/${own ? transfer : name}`));
    if (now - at <= retention) continue;
    if (own) await drop(dir, transfer);
    else await fsp.rm(`${dir}/${name}`, { force: true });
  }
}

/** The daemon’s regular sweep of the transfers it keeps (daemon-scan.mjs’s armSweep). @param {Daemon} d */
export async function sweepTransfers(d) {
  await sweep(d, d.p.transfers, d.settings.logRetention, Date.now());
  // The hash kept for a transfer that’s gone, swept or abandoned, goes too.
  const hashes = hashesOf(d);
  for (const transfer of [...hashes.keys()]) if (!(await readRecord(d, d.p.transfers, transfer))) hashes.delete(transfer);
}

/** How many transfers’ hashes a daemon keeps, for its tests. @param {Daemon} d */
export const hashesHeld = (d) => hashesOf(d).size;

/** The folder, made private if it isn’t there. @param {Daemon} d */
async function folder(d) {
  await fsp.mkdir(d.p.transfers, { recursive: true, mode: DIR_MODE });
  return d.p.transfers;
}

/** What the transfers from Postbox under way still have to write, together. @param {Daemon} d @param {string} dir */
async function stillToCome(d, dir) {
  let bytes = 0;
  for (const name of await fsp.readdir(dir).catch(() => /** @type {string[]} */ ([]))) {
    const transfer = name.replace(/\.json$/, '');
    if (!name.endsWith('.json') || !TRANSFER_RE.test(transfer)) continue;
    const rec = await readRecord(d, dir, transfer);
    if (rec?.way === 'in' && !rec.whole) bytes += Math.max(0, rec.size - (await held(dir, transfer)));
  }
  return bytes;
}

/**
 * Why a new transfer from Postbox can’t begin, or '': what it and the others under way still have to write must leave
 * RESERVE_BYTES free. A host that can’t say how much room it has takes none. @param {Daemon} d @param {string} dir @param {number} size
 */
async function noRoom(d, dir, size) {
  /** @type {(dir: string) => Promise<{ bsize: number, bavail: number }>} */
  const statfs = /** @type {any} */ (d).statfs ?? fsp.statfs; // a test’s, or the disk’s
  const fs = await statfs(dir).catch(() => null);
  if (!fs) return 'The host couldn’t read how much room its disk has, so it takes no file.';
  const free = fs.bavail * fs.bsize;
  const want = size + (await stillToCome(d, dir));
  return free - want < RESERVE_BYTES
    ? `The host has ${Math.floor(free / 1024 ** 2)} MiB free, too little for ${Math.ceil(want / 1024 ** 2)} MiB still to come and the 1 GiB it keeps free.`
    : '';
}

/** Each daemon’s transfers being begun, one after another. @type {WeakMap<object, Promise<unknown>>} */
const beginning = new WeakMap();

/**
 * Begins a transfer from Postbox, or says why it can’t: one at a time on a daemon, so each new one’s room check counts
 * the record of the one begun before it. @param {Daemon} d @param {string} dir @param {any} m @returns {Promise<string>}
 */
function begin(d, dir, m) {
  const mine = (beginning.get(d) ?? Promise.resolve()).then(async () => {
    await sweep(d, dir, d.settings.logRetention, Date.now());
    const why = await noRoom(d, dir, m.size);
    if (why) return why;
    await fsp.writeFile(bytesOf(dir, m.transfer), '', { mode: FILE_MODE, flag: 'wx' });
    await writeRecord(dir, m.transfer, { way: 'in', size: m.size, whole: false, at: Date.now() });
    return '';
  });
  beginning.set(
    d,
    mine.catch(() => {}),
  );
  return mine;
}

/** Each transfer’s puts, in turn, by daemon. @type {WeakMap<object, Map<string, Promise<void>>>} */
const turns = new WeakMap();

/**
 * `file-put`: one chunk of a file from Postbox. Puts for one transfer take turns, from whichever connection: after a
 * reconnect the old one’s may still be writing as the new one’s comes, and each must see what the other wrote.
 * @param {Daemon} d @param {Conn} c @param {any} m
 */
export function putChunk(d, c, m) {
  let byDaemon = turns.get(d);
  if (!byDaemon) turns.set(d, (byDaemon = new Map()));
  const map = byDaemon;
  // Only the disk work and the hash take turns. The answer goes outside them, and nothing waits for it to drain: an
  // answer stuck on a connection that dropped would otherwise hold up this transfer’s puts on the next one, and with
  // them everything that connection asks after.
  const mine = (map.get(m.transfer) ?? Promise.resolve()).then(() => putInTurn(d, m));
  const tail = mine.then(
    () => {},
    () => {},
  );
  map.set(m.transfer, tail);
  void tail.then(() => map.get(m.transfer) === tail && map.delete(m.transfer));
  return mine.then(({ type, body }) => void send(c, type, body));
}

/**
 * The put’s disk work, in its transfer’s turn: the answer to send. @param {Daemon} d @param {any} m
 * @returns {Promise<{ type: 'file-took' | 'file-gone', body: Record<string, unknown> }>}
 */
async function putInTurn(d, m) {
  const dir = await folder(d);
  const gone = (/** @type {string} */ why) => ({ type: /** @type {const} */ ('file-gone'), body: { transfer: m.transfer, why } });
  const took = (/** @type {number} */ next) => ({ type: /** @type {const} */ ('file-took'), body: { transfer: m.transfer, offset: m.offset, next } });
  let rec = await readRecord(d, dir, m.transfer);
  // A record whose bytes are gone, as after someone deleted them, starts over.
  if (rec && rec.way === 'in' && !rec.whole && !(await changedAt(bytesOf(dir, m.transfer)))) {
    await drop(dir, m.transfer);
    hashesOf(d).delete(m.transfer);
    rec = undefined;
  }
  if (!rec) {
    if (m.offset !== 0) return took(0);
    const why = await begin(d, dir, m);
    if (why) return gone(why);
    rec = await readRecord(d, dir, m.transfer);
    if (!rec) return gone('The host couldn’t keep a record of the file.');
  }
  if (rec.way !== 'in' || rec.size !== m.size) return gone('That isn’t the file this transfer began as.');
  const have = await held(dir, m.transfer);
  if (m.offset !== have || rec.whole) return took(have);
  const hashes = hashesOf(d);
  let state = hashes.get(m.transfer);
  // Begun before this daemon started, so no hash of it is kept: it starts over rather than read what it holds again.
  if (!state || state.at !== have) {
    hashes.set(m.transfer, (state = { at: 0, hash: createHash('sha256') }));
    if (have) {
      await fsp.truncate(bytesOf(dir, m.transfer), 0);
      return took(0);
    }
  }
  const bytes = Buffer.from(m.base64, 'base64');
  if (bytes.length !== base64Bytes(m.base64)) return gone('That chunk isn’t base64.');
  if (bytes.length) {
    const fh = await fsp.open(bytesOf(dir, m.transfer), 'r+');
    try {
      await fh.write(bytes, 0, bytes.length, have);
    } finally {
      await fh.close();
    }
  }
  state.hash.update(bytes);
  const next = have + bytes.length;
  // The last chunk brings the file’s hash; one without it can’t make it whole.
  if (next === rec.size && !m.sha256) return gone('The last chunk came without the file’s SHA-256.');
  state.at = next;
  // The last chunk, or an empty file’s only put: it’s whole only if it’s the file that was sent.
  if (next === rec.size) {
    hashes.delete(m.transfer);
    if (state.hash.digest('hex') !== m.sha256) {
      await drop(dir, m.transfer);
      return gone('The file that came isn’t the one sent: its SHA-256 differs.');
    }
    await writeRecord(dir, m.transfer, { ...rec, sha256: m.sha256, whole: true });
  }
  return took(next);
}

/** `file-read`: the next chunk of a file the daemon recorded for Postbox. @param {Daemon} d @param {Conn} c @param {any} m */
export async function readChunk(d, c, m) {
  const dir = await folder(d);
  const rec = await readRecord(d, dir, m.transfer);
  const gone = (/** @type {string} */ why) => void send(c, 'file-gone', { transfer: m.transfer, why });
  if (rec?.way !== 'out') return gone('There’s no such file to send on this host.');
  if ((await held(dir, m.transfer)) !== rec.size) return gone('The file changed on the host since it was recorded.');
  if (m.offset > rec.size) return gone('That’s past the file’s end.');
  const bytes = Buffer.alloc(Math.min(m.max ?? CHUNK_BYTES, rec.size - m.offset));
  const fh = await fsp.open(bytesOf(dir, m.transfer), 'r');
  try {
    await fh.read(bytes, 0, bytes.length, m.offset);
  } finally {
    await fh.close();
  }
  await send(c, 'file-chunk', { transfer: m.transfer, offset: m.offset, base64: bytes.toString('base64') });
}

/** `file-end`: Postbox is done with a transfer. @param {Daemon} d @param {any} m */
export async function endTransfer(d, m) {
  hashesOf(d).delete(m.transfer);
  await drop(await folder(d), m.transfer);
}

/**
 * Records a file on the host for Postbox to read, moving it into the transfers folder, with the size and SHA-256 its maker
 * counted as it wrote it: the file isn’t read again to hash it. @param {Daemon} d @param {string} path
 * @param {{ size: number, sha256: string }} sum @returns {Promise<{ transfer: string, size: number, sha256: string }>}
 */
export async function offer(d, path, { size, sha256 }) {
  /** A file of its own, of the size it was written as: not a link, a folder or a pipe, nor one with a second name. @param {import('node:fs').Stats} st */
  const own = (st) => st.isFile() && st.nlink === 1 && st.size === size;
  const notOwn = 'the file to send isn’t a file of its own of the size it was written as';
  // Checked before it’s moved in, so nothing else ever lands among the transfers.
  const before = await fsp.lstat(path).catch(() => null);
  if (!before || !own(before)) throw new Error(notOwn);
  const dir = await folder(d);
  await sweep(d, dir, d.settings.logRetention, Date.now());
  const transfer = randomUUID();
  // A file on another disk can’t be renamed in: it’s copied, then removed.
  await fsp.rename(path, bytesOf(dir, transfer)).catch(async (e) => {
    if (e.code !== 'EXDEV') throw e;
    await fsp.copyFile(path, bytesOf(dir, transfer));
    await fsp.rm(path, { force: true });
  });
  // And again as it is now, opened through no link and without waiting on a pipe, before its mode is set.
  let fits = false;
  const fh = await fsp.open(bytesOf(dir, transfer), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch(() => null);
  if (fh) {
    try {
      fits = own(await fh.stat());
      if (fits) await fh.chmod(FILE_MODE);
    } finally {
      await fh.close();
    }
  }
  if (!fits) {
    await drop(dir, transfer);
    throw new Error(notOwn);
  }
  await writeRecord(dir, transfer, { way: 'out', size, sha256, whole: true, at: Date.now() });
  return { transfer, size, sha256 };
}

/** Where a whole file from Postbox is, for what it was sent for, or null. @param {Daemon} d @param {string} transfer */
export async function received(d, transfer) {
  if (!TRANSFER_RE.test(transfer)) return null;
  const dir = await folder(d);
  const rec = await readRecord(d, dir, transfer);
  return rec?.way === 'in' && rec.whole ? bytesOf(dir, transfer) : null;
}
