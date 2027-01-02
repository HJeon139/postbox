// The blob folder’s pass at load (#2230, designs/architecture/disk.md, “Files in blobs/”), after the store holds its
// folder and before anything else writes. It deletes a file only on two counts: an erased conversation released it
// (erased-files.mjs), and a recount finds nothing else that names it (file-recount.mjs). Absence alone is never evidence,
// as for assets (asset-orphans.mjs): a file nothing names and nothing released stays.

import { writeFileSync } from 'node:fs';
import { readdir, readFile, rm, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { apply } from '../shared/state.mjs';
import { releasesOf } from './erased-files.mjs';
import { each, readText, recount } from './file-recount.mjs';
import { OURS } from './store-format.mjs';

/** How long an upload an erased conversation sent may still be in a draft in someone’s browser: its file stays at least this long. */
export const DRAFT_MS = 7 * 24 * 60 * 60 * 1000;

/** How many files one load looks into, about, so its memory has a bound: the rest wait for the next. */
const MOST = 100_000;

/** How many loads may stop partway before this version leaves the files alone. */
const TRIES = 3;

/**
 * Runs the pass under a mark in the data folder, which counts the loads that stopped partway, such as one that ran out
 * of memory: after TRIES of them this version doesn’t try again, so Postbox opens. A load stopped by a signal isn’t counted.
 * @param {import('./store.mjs').Store} store @param {(line: string) => void} warn @param {() => Promise<void>} pass
 */
async function counted(store, warn, pass) {
  const mark = store.at('clearing-files');
  const [version, tries] = (await readFile(mark, 'utf8').catch(() => '')).split(' ');
  const before = version === OURS ? Number(tries) || 0 : 0;
  if (before >= TRIES) {
    warn(
      `Postbox stopped ${TRIES} times while it cleared the files of deleted conversations, so this version leaves them. Delete ${mark} to have it try again.`,
    );
    return;
  }
  const write = (/** @type {number} */ n) => writeFileSync(mark, `${OURS} ${n}`);
  try {
    write(before + 1);
  } catch {
    // a full disk may refuse it, and deleting is what helps then
  }
  const stopped = (/** @type {NodeJS.Signals} */ signal) => {
    try {
      write(before);
    } finally {
      for (const s of SIGNALS) process.off(s, stopped);
      if (!process.listenerCount(signal)) process.kill(process.pid, signal); // as it would have ended with no listener
    }
  };
  const SIGNALS = /** @type {const} */ (['SIGINT', 'SIGTERM', 'SIGHUP']);
  for (const s of SIGNALS) process.on(s, stopped);
  try {
    await pass();
  } finally {
    for (const s of SIGNALS) process.off(s, stopped);
    await rm(mark, { force: true }).catch(() => {});
  }
}

/**
 * Deletes the released files nothing names. Housekeeping, so nothing in it keeps Postbox from opening, or leaves its
 * store closed: a failure is said.
 * @param {import('./store.mjs').Store} store @param {import('./blobs.mjs').Blobs} blobs
 * @param {{ warn?: (line: string) => void, now?: number }} [o]
 */
export async function sweepFiles(store, blobs, { warn = console.warn, now = Date.now() } = {}) {
  const { erased, fileReleases } = store.state;
  if (!Object.keys(erased).length && !Object.values(fileReleases).some((kind) => kind !== 'upload')) return;
  await counted(store, warn, () =>
    sweep(store, blobs, warn, now).catch((e) =>
      warn(`Postbox didn’t finish clearing the files of deleted conversations: ${e.message}. The rest stay, and it tries again at its next start.`),
    ),
  );
}

/**
 * The hashes this load may delete: each released one, and those the released archives name, which nothing else says. An
 * archive waits with `later` when it can’t be read, or there’s no room for what it names. @param {Record<string, string>} released @param {import('./blobs.mjs').Blobs} blobs
 */
async function candidatesOf(released, blobs) {
  const of = (/** @type {string} */ kind) => Object.keys(released).filter((name) => released[name] === kind);
  const hashes = new Set(of('file').slice(0, MOST));
  /** @type {Map<string, Set<string>>} */ const archives = new Map();
  for (const sha of of('archive')) {
    if (hashes.size >= MOST) break;
    /** @type {Set<string>} */ const inside = new Set();
    const see = (/** @type {string} */ text) => {
      for (const m of text.matchAll(/"sha256":"([0-9a-f]{64})"/g)) inside.add(m[1]);
    };
    const read = await readText(blobs.pathOf(sha), { sha256: sha }, see).then(
      () => true,
      (e) => e.code === 'ENOENT', // deleted at a load that stopped before it recorded it, after what it names
    );
    if (!read) continue;
    archives.set(sha, inside);
    for (const h of inside) hashes.add(h);
  }
  return { hashes, archives };
}

/**
 * Puts the log on disk, without writing to it, so a power cut can’t take back an erase whose files are gone. The load
 * has synced everything else. @param {import('./store.mjs').Store} store
 */
async function syncLog(store) {
  const fh = await store.io.open(store.at(store.segment), 'r').catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
  try {
    await fh?.sync();
  } finally {
    await fh?.close();
  }
}

/**
 * A blob’s links by extension (Blobs.typedPathOf), by what each is named by, its hash or its upload’s id: while one
 * stays, so do the bytes. Never by the file it links to: a folder put back from a copy has files there, not links.
 * @param {string} dir
 */
async function typedLinks(dir) {
  const names = await readdir(join(dir, 'typed')).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));
  /** @type {Map<string, string[]>} */ const links = new Map();
  for (const name of names) {
    const by = name.split('.')[0];
    links.set(by, [...(links.get(by) ?? []), join(dir, 'typed', name)]);
  }
  return links;
}

/** The links of these hashes: each one’s own, and its uploads’. @param {Map<string, string[]>} links @param {any[]} files  the upload records */
function linksByHash(links, files) {
  for (const f of files) {
    const own = links.get(f.id);
    if (own) links.set(f.sha256, [...(links.get(f.sha256) ?? []), ...own]);
  }
  return links;
}

/** Deletes these files with their links, and gives those that are gone. @param {import('./blobs.mjs').Blobs} blobs @param {string[]} hashes @param {Map<string, string[]>} links @param {(line: string) => void} warn */
async function deleteAll(blobs, hashes, links, warn) {
  /** @type {string[]} */ const gone = [];
  await each(hashes, async (sha) => {
    try {
      for (const path of [...(links.get(sha) ?? []), blobs.pathOf(sha)]) await unlink(path).catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
      gone.push(sha);
    } catch (e) {
      warn(`Postbox couldn’t delete a released file: ${/** @type {Error} */ (e).message}. It tries again at the next start.`);
    }
  });
  return gone;
}

/**
 * Takes out of `looked` the files an upload keeps. One no erase released was never sent, or is in a conversation that’s
 * here. One an erase did release may still be in a draft while it’s recent, so its file waits.
 * @param {any[]} files  the upload records @param {Record<string, string>} released @param {Set<string>} looked @param {number} now
 * @returns {{ waiting: Set<string>, uploads: Map<string, string> }}  uploads: the others, id → hash, which a text may name
 */
function uploadsKeep(files, released, looked, now) {
  /** @type {Set<string>} */ const waiting = new Set();
  /** @type {Map<string, string>} */ const uploads = new Map();
  const ours = files.filter((f) => looked.has(f.sha256));
  // An id from before they had 8 letters or digits (#713) can’t be told in a text, so it counts as named.
  for (const f of ours)
    if (released[f.id] !== 'upload' || !/^fi_\w{8}$/.test(f.id)) looked.delete(f.sha256);
    else if (now - f.at >= DRAFT_MS) uploads.set(f.id, f.sha256);
    else waiting.add(f.sha256);
  for (const sha of waiting) looked.delete(sha);
  return { waiting, uploads };
}

/**
 * Deletes what it can of the released files, and gives the names to drop from the releases: those deleted, with their
 * uploads, and those something names.
 * @param {import('./store.mjs').Store} store @param {import('./blobs.mjs').Blobs} blobs @param {Record<string, string>} released
 * @param {(line: string) => void} warn @param {number} now @returns {Promise<string[]>}
 */
async function clear(store, blobs, released, warn, now) {
  const files = Object.values(store.state.files);
  const { hashes, archives } = await candidatesOf(released, blobs);
  const all = new Set([...hashes, ...archives.keys()]);
  const looked = new Set(all);
  const { waiting, uploads } = uploadsKeep(files, released, looked, now);
  if (looked.size) await recount(store, blobs, looked, uploads);
  if (looked.size) await syncLog(store);
  const links = linksByHash(await typedLinks(blobs.dir), files);
  const dead = [...looked].filter((sha) => !archives.has(sha));
  const gone = new Set(await deleteAll(blobs, dead, links, warn));
  // An archive goes last, once everything it names is settled: deleted, or named by something else.
  const open = (/** @type {string} */ sha) => waiting.has(sha) || (looked.has(sha) && !gone.has(sha));
  const done = [...archives].filter(([sha, inside]) => looked.has(sha) && ![...inside].some(open)).map(([sha]) => sha);
  for (const sha of await deleteAll(blobs, done, links, warn)) gone.add(sha);
  const settled = [...all].filter((sha) => Object.hasOwn(released, sha) && !open(sha));
  return [...settled, ...files.filter((f) => gone.has(f.sha256) && Object.hasOwn(released, f.id)).map((f) => f.id)];
}

/**
 * The pass. Nothing is written before the deletes, since a full disk is when they’re needed most; cut off before the
 * commit that records them, the next load finds the files gone.
 * @param {import('./store.mjs').Store} store @param {import('./blobs.mjs').Blobs} blobs @param {(line: string) => void} warn @param {number} now
 */
async function sweep(store, blobs, warn, now) {
  const { state } = store;
  // First, what a Postbox that stopped just after an erase never released.
  const events = Object.entries(state.erased).flatMap(([key, list]) => [...releasesOf(key, list, state.files)].map((data) => ({ type: 'file.release', data })));
  const after = { erased: {}, fileReleases: { ...state.fileReleases } };
  for (const { type, data } of events) apply(after, type, data);
  const names = state.incomplete ? [] : await clear(store, blobs, after.fileReleases, warn, now);
  if (names.length) events.push(/** @type {any} */ ({ type: 'file.released', data: { names } }));
  if (!events.length) return;
  try {
    await store.commit(events);
  } catch (e) {
    const { cause, message } = /** @type {Error & { cause?: Error }} */ (e); // the store’s own words say it stays closed
    warn(
      `Postbox cleared the files of deleted conversations that nothing else names, but couldn’t record it: ${cause?.message ?? message}. Its next start does.`,
    );
    // A failed write closes the store, and this one isn’t worth that: Retry opens it again, if the disk answers.
    await store.reload().catch(() => {});
  }
}
