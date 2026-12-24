// What a review keeps of each revision it replaces (#2213, designs/review-experience.md, “Older revisions”), so the
// person can open one and read it with the comments made on it: the item’s `past` names each, and its text is a file of
// its own. Texts stay out of the item, which goes to every page and into every snapshot: thirty of them can be megabytes.
//
// The files are reviews/<thread id>/<item id>.texts/<revision> in the data folder, under the conversation they belong to
// (designs/review-experience.md, “Older revisions”), so erasing it removes them
// (server/review-folders.mjs). They aren’t in the blob store: that shares one file between everything with the same
// bytes, and nothing there says when it can go.

import { createHash, randomBytes } from 'node:crypto';
import { closeSync, fsyncSync, openSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { open, readFile, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { SAME_ORIGIN_ONLY, sameFiles } from './review-files.mjs';
import { madeFolder, madeFolders, reviewFolder, syncFolder, syncFolderSoon } from './review-folders.mjs';

/**
 * A revision a review replaced: when it came, or null when that wasn’t recorded; its text’s hash, or none for an app
 * review or a store kept in memory; what that text was, and its title and files when the next one’s differ, each file’s name, ref
 * and SHA-256, with those it was shown without; and, of an inline review, the threads started on it, each at its first place.
 * @typedef {{ revision: number, at: number | null, sha256?: string, format?: string, language?: string, title?: string, files?: [string, string | null, string][], skipped?: any[], threads?: { id: string, line?: number, col?: number, endLine?: number, endCol?: number }[] }} PastRevision
 */

const PLACE = /** @type {const} */ (['line', 'col', 'endLine', 'endCol']);

const hashOf = (/** @type {string | Buffer} */ text) => createHash('sha256').update(text).digest('hex');

/** A review’s folder of texts, or null for a store kept in memory. @param {any} store @param {string} threadId @param {string} itemId */
const textsOf = (store, threadId, itemId) => reviewFolder(store, threadId, `${itemId}.texts`);

/** Where a text is drafted before it has its name: a name of this process’s own. @param {string} folder @param {string} name */
const draftOf = (folder, name) => join(folder, `${name}.${process.pid}.${randomBytes(4).toString('hex')}.draft`);

/**
 * Writes a text whole or not at all: synced, then renamed to its name, and the folder synced, so the commit that names
 * it never finds half of it, or none. In place, not awaited, where it wasn’t written ahead (keepTextAhead): an update is
 * decided and written in one step. One a crash left unnamed is written over when that revision comes again.
 * @param {string} folder @param {string} name @param {string} text
 */
function writeText(folder, name, text) {
  madeFolder(folder);
  const draft = draftOf(folder, name);
  try {
    const fd = openSync(draft, 'wx', 0o600);
    try {
      writeFileSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(draft, join(folder, name));
    syncFolder(folder);
  } catch (e) {
    rmSync(draft, { force: true });
    throw e;
  }
}

/** writeText off the server’s thread: the same steps, each awaited. @param {string} folder @param {string} name @param {string} text */
async function writeTextSoon(folder, name, text) {
  const made = madeFolders(folder);
  const draft = draftOf(folder, name);
  try {
    const handle = await open(draft, 'wx', 0o600);
    try {
      await handle.writeFile(text);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(draft, join(folder, name));
    for (const named of [...made, folder]) await syncFolderSoon(named);
  } catch (e) {
    await rm(draft, { force: true });
    throw e;
  }
}

/** The texts written ahead of the revision that names them, by path: each one’s hash. @type {Map<string, string>} */
const ahead = new Map();

/**
 * Writes the text a revision will replace, in the review’s turn and before it’s decided in one tick, so its syncs don’t
 * stop the server’s thread: a busy disk took seconds over them, and every conversation waited (#2602). The tick finds it
 * written (keepText). One that fails is written again there, which says why. A review that’s gone, or a store that
 * takes nothing more, gets none: a delete may have set the folder aside. Gives where it’s noted, for forgetAhead.
 * @param {any} store @param {string} threadId @param {any} item  the review as the revision will replace it
 * @returns {Promise<string | null>}
 */
export async function keepTextAhead(store, threadId, item) {
  const folder = textsOf(store, threadId, item.id);
  const text = item.block.content;
  if (!folder || typeof text !== 'string' || !store.writable || store.retiring || !store.pending.item(threadId, item.id)) return null;
  const path = join(folder, String(item.revision ?? 1));
  try {
    await writeTextSoon(folder, String(item.revision ?? 1), text);
    ahead.set(path, hashOf(text));
  } catch {
    ahead.delete(path);
  }
  return path;
}

/** Forgets texts written ahead that no revision named: the change was refused, stopped or decided nothing. @param {(string | null)[]} paths */
export function forgetAhead(paths) {
  for (const path of paths) if (path) ahead.delete(path);
}

/**
 * Puts the replaced text on disk, unless it was written ahead, and gives its hash, or undefined where there’s none to
 * keep: an app review’s, or with a store kept in memory. @param {any} store @param {string} threadId @param {any} item
 * @returns {string | undefined}
 */
function keepText(store, threadId, item) {
  const folder = textsOf(store, threadId, item.id);
  if (!folder || typeof item.block.content !== 'string') return undefined;
  const name = String(item.revision ?? 1);
  const sha256 = hashOf(item.block.content);
  const written = ahead.get(join(folder, name)) === sha256;
  ahead.delete(join(folder, name));
  if (!written) writeText(folder, name, item.block.content);
  return sha256;
}

/** What an entry of `past` keeps of its revision’s files, where the next one’s differ. @param {any} item @param {{ files?: any[], skipped?: any[] }} next */
function filesOf({ files = [], skipped = [] }, next) {
  if (sameFiles(files, next.files ?? []) && JSON.stringify(skipped) === JSON.stringify(next.skipped ?? [])) return {};
  return { files: files.map((/** @type {any} */ f) => [f.name, f.ref, f.sha256]), ...(skipped.length ? { skipped } : {}) };
}

/**
 * A review’s `past` once a new revision replaces this one. Each thread is filed once, under the revision it was started
 * on, where it was there: that never changes, while its line in the draft goes on with the text. Throws when the text can’t be
 * written: losing a revision’s text without a word would leave a hole in the record.
 * @param {any} store @param {string} threadId @param {any} item  the review as it is, before the revision
 * @param {any} block  the revision @param {{ files?: any[], skipped?: any[] }} [next]  the files it shows, and those it’s shown without
 * @returns {PastRevision[]}
 */
export function pastWith(store, threadId, item, block, next = item) {
  /** @type {PastRevision[]} */
  const past = item.past ?? [];
  const filed = new Set(past.flatMap((p) => (p.threads ?? []).map((t) => t.id)));
  const { format, language, title } = item.block;
  const threads = (item.block.threads ?? [])
    .filter((/** @type {any} */ t) => !filed.has(t.id))
    .map((/** @type {any} */ t) => ({ id: t.id, ...Object.fromEntries(PLACE.filter((k) => t[k] !== undefined).map((k) => [k, t[k]])) }));
  const sha256 = keepText(store, threadId, item);
  const revision = item.revision ?? 1;
  const at = item.revisedAt ?? (revision === 1 ? item.at : null) ?? null;
  const entry = {
    revision,
    at,
    ...(sha256 ? { sha256 } : {}),
    format,
    ...(language ? { language } : {}),
    ...(title === block.title ? {} : { title }),
    ...filesOf(item, next),
    threads,
  };
  return [...past, entry];
}

/**
 * The route’s answer for an older revision’s text: text, never run as a page, checked against its hash. Null for
 * anything else, so the route answers every miss alike and a request never names a file.
 * @param {any} store @param {string} threadId @param {string} itemId @param {string} revision
 * @returns {Promise<{ bytes: Buffer, headers: Record<string, string> } | null>}
 */
export async function servedRevision(store, threadId, itemId, revision) {
  const entry = (store.item(threadId, itemId)?.past ?? []).find((/** @type {PastRevision} */ p) => String(p.revision) === revision);
  const folder = textsOf(store, threadId, itemId);
  if (!entry?.sha256 || !folder) return null;
  const bytes = await readFile(join(folder, String(entry.revision))).catch(() => null);
  if (!bytes || hashOf(bytes) !== entry.sha256) return null;
  const headers = {
    'content-type': 'text/plain; charset=utf-8',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "sandbox; default-src 'none'",
    'cache-control': 'no-store',
    ...SAME_ORIGIN_ONLY,
  };
  return { bytes, headers };
}

/** What the agent is told when a replaced text can’t be written, so the revision isn’t applied. @param {any} item @param {unknown} e */
export const notKept = (item, e) => {
  const code = /** @type {any} */ (e)?.code;
  const why = code === 'ENOSPC' ? 'the disk is full' : (code ?? (e instanceof Error ? e.message : String(e)));
  return {
    ok: false,
    message: `The update wasn’t applied: Postbox couldn’t keep the text of revision ${item.revision ?? 1} (${why}), which the person can open after this one. Tell the person, so they can free space or check Postbox’s data folder, then send the update again.`,
  };
};
