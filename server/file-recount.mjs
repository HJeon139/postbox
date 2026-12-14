// The recount behind the blob folder’s pass at load (file-orphans.mjs, #2230, designs/architecture/disk.md, “Files in
// blobs/”): which of the files about to be deleted something still names. It reads the whole state as text, so it finds
// a hash, a blob’s path or an upload’s id wherever a record keeps one, and every file Postbox keeps whose text can name
// one: archived turns, long requests kept for host turns, live apps’ data files, rooms’ assets, what reviews keep, and
// agents’ memory. One that can’t be read throws, and nothing is deleted.
//
// It keeps only what it looks for, and reads files a chunk at a time, so its memory doesn’t grow with what it reads.

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { hashedFiles, wholeJournals } from './review-on-disk.mjs';

/** How many files are read at once. */
const AT_ONCE = 8;
/** The longest name looked for, a hash as a blob’s path or a JSON field, so one cut by a chunk’s end is whole in the next. */
const LONGEST = 100;

/** Does each, some at once. @template T @param {Iterable<T>} all @param {(one: T) => Promise<void>} act */
export async function each(all, act) {
  const list = [...all];
  for (let i = 0; i < list.length; i += AT_ONCE) await Promise.all(list.slice(i, i + AT_ONCE).map(act));
}

/**
 * Reads a file’s text to `see`, a chunk at a time. With a hash, throws when the bytes aren’t the ones it names. One
 * that may be an image names nothing when its start isn’t text, so it’s left there. Any other is read whole, since a
 * power cut can leave zeros in it.
 * @param {string} path @param {{ sha256: string | null, image?: boolean }} o @param {(text: string) => void} see
 */
export async function readText(path, { sha256, image = false }, see) {
  const hash = createHash('sha256');
  let tail = '';
  for await (const chunk of createReadStream(path, { highWaterMark: 1 << 20 })) {
    if (image && !tail && chunk.subarray(0, 8192).includes(0)) return;
    hash.update(chunk);
    const text = tail + chunk.toString('latin1'); // what’s looked for is ASCII
    see(text);
    tail = text.slice(-LONGEST);
  }
  if (sha256 && hash.digest('hex') !== sha256) throw new Error(`${path} is damaged`);
}

/** The state’s records one at a time, since a state as one string can be longer than a string may be (#1180). @param {any} state */
function* records({ files: _, fileReleases: _released, erased: _erased, ...rest }) {
  for (const value of Object.values(rest))
    for (const entry of value && typeof value === 'object' ? Object.values(value) : [value])
      if (Array.isArray(entry)) yield* entry;
      else yield entry;
}

/** Every file under a folder, none if it isn’t there. Throws at a link, since what it leads to isn’t read. @param {string} dir @returns {AsyncGenerator<string>} */
async function* filesUnder(dir) {
  const entries = await readdir(dir, { withFileTypes: true }).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
  for (const e of entries)
    if (e.isDirectory()) yield* filesUnder(join(dir, e.name));
    else if (e.isFile()) yield join(dir, e.name);
    else if (e.isSymbolicLink()) throw new Error(`${join(dir, e.name)} is a link, which Postbox doesn’t follow`);
}

/**
 * Takes out of `looked` each hash a text names, bare or as a blob’s path, or through an upload’s id.
 * @param {string} text @param {Set<string>} looked @param {Map<string, string>} uploads  id → hash
 */
function strike(text, looked, uploads) {
  if (!looked.size) return;
  for (const [run] of text.replace(/%2f/gi, '/').matchAll(/[0-9a-f/]{64,}/g))
    for (let i = 0; i + 64 <= run.length; i++) {
      looked.delete(run.slice(i, i + 64));
      if (run[i + 2] === '/') looked.delete(run.slice(i, i + 2) + run.slice(i + 3, i + 65));
    }
  for (const [id] of text.matchAll(/fi_\w{8}/g)) if (uploads.has(id)) looked.delete(/** @type {string} */ (uploads.get(id)));
}

/**
 * Leaves in `looked` only the hashes nothing names.
 * @param {import('./store.mjs').Store} store @param {import('./blobs.mjs').Blobs} blobs @param {Set<string>} looked
 * @param {Map<string, string>} uploads  the uploads that name one of them, id → hash
 */
export async function recount(store, blobs, looked, uploads) {
  const { state, dir } = store;
  const data = /** @type {string} */ (dir);
  /** Each file to read, by path, with its hash when a record names it. @type {Map<string, { sha256: string | null, image?: boolean }>} */ const documents =
    new Map();
  for (const folder of ['assets', 'reviews', 'memory'])
    for await (const path of filesUnder(join(data, folder))) documents.set(path, { sha256: null, image: folder === 'assets' });
  await wholeJournals(store);
  for (const { path, sha256, mayBeGone } of hashedFiles(store)) if (!mayBeGone || documents.has(path)) documents.set(path, { sha256 });
  for (const record of records(state)) {
    const text = JSON.stringify(record) ?? '';
    strike(text, looked, uploads);
    const named = [...text.matchAll(/"(?:archived":|messageRef":\{"sha256":)"([0-9a-f]{64})"/g)].map((m) => m[1]);
    if (record?.kind === 'turn-archive') named.push(record.sha256);
    for (const sha256 of named) documents.set(blobs.pathOf(sha256), { sha256 });
  }
  // An app’s data file that’s gone names nothing, and stops no clearing (one that’s there and can’t be read does).
  /** @type {Set<string>} */ const mayBeGone = new Set();
  for (const app of Object.values(state.apps))
    for (const f of (app.versions ?? []).flatMap((/** @type {any} */ v) => v.files ?? [])) {
      const path = blobs.pathOf(f.sha256);
      if (documents.has(path)) continue;
      mayBeGone.add(path);
      documents.set(path, { sha256: f.sha256, image: true });
    }
  for (const asset of Object.values(state.assets))
    for (const v of asset.versions)
      if (v.sha256 && !v.pruned) documents.set(join(data, 'assets', v.sha256.slice(0, 2), v.sha256.slice(2)), { sha256: v.sha256, image: true });
  await each(documents, async ([path, how]) => {
    if (!looked.size) return;
    await readText(path, how, (text) => strike(text, looked, uploads)).catch((e) => (e.code === 'ENOENT' && mayBeGone.has(path) ? null : Promise.reject(e)));
  });
}
