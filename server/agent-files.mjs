// Files an agent names for an app (#54): its code (codePath) and data files, read from its own folders under the
// same limits as an inline call. Each is an Assets method’s body (server/asset-service.mjs), with the service first.

import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, resolve, sep } from 'node:path';
import { LIMITS, limitText } from '../shared/limits.mjs';
import { workFolder } from './adapters/folder.mjs';
import { fromHostsCopy } from './adapters/hosts-copy.mjs';
import { failedWith } from './error-words.mjs';
import { readCappedFrom } from './read-capped.mjs';

/** A data file of an app’s version, stored by its hash (#54). @typedef {{ name: string, sha256: string, size: number }} AppFile */
export const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
/** A file an agent named that Postbox can’t use; its message goes back to the agent, and code says which way it failed (review-skips.mjs). */
export class AgentFileError extends Error {
  /** @param {string} message @param {import('./review-skips.mjs').SkipCode} [code] */
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

// ── Files an agent names (#54) ─────────────────────────────────────────────────────

/** The folders an agent works in: its own (where it starts), the project’s, and any added for the conversation. */
export async function agentFolders(assets, sessionId) {
  const se = assets.sessions.get(sessionId);
  const persona = assets.personas.forSession(se);
  const project = assets.store.state.projects[assets.store.state.threads[se.threadId]?.projectId] ?? null;
  const adapter = assets.placement.requestAdapter(se.handle, persona);
  const own = await workFolder(adapter, persona, project);
  // A child here in a host’s copy has that copy alone: the project’s folder here, and what was added here, were never
  // its host parent’s (#2592; adapters/hosts-copy.mjs).
  if (fromHostsCopy(persona)) return [own].filter(Boolean);
  return [...new Set([own, project?.folder, ...(se.addDirs ?? [])].filter(Boolean))];
}

/** Whether a path is one of the folders or under one. @param {(string | null)[]} roots @param {string} p */
const insideAny = (roots, p) => roots.some((r) => r && (p === r || p.startsWith(r + sep)));

/**
 * How a checked file is opened (#780): never through a link at the end of its path, so one swapped in after the
 * check fails with ELOOP (EMLINK on some BSDs), and never waiting on a FIFO swapped in for it, as
 * server/remote/host/broker-files.mjs opens one. Neither flag changes how a regular file reads.
 */
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);

/**
 * Whether the file open is still the one checked at real (#780): real still resolves to itself, in the folders, and
 * names the very file open (device and inode). A folder on its path swapped for a link fails one or the other.
 * @param {import('node:fs').BigIntStats} opened @param {string} real @param {(string | null)[]} roots
 */
async function stillThere(opened, real, roots) {
  const now = await realpath(real).catch(() => null);
  if (now !== real || !insideAny(roots, now)) return false;
  const at = await lstat(real, { bigint: true }).catch(() => null);
  return !!at && at.dev === opened.dev && at.ino === opened.ino;
}

/**
 * A file an agent named, read whole (withAgentFile). Larger than max bytes is refused before it’s read.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @param {unknown} path @param {number} max @param {string} what  how the error names it
 * @param {AgentFileHooks} [hooks]
 */
export const agentFile = (assets, sessionId, path, max, what, hooks = {}) =>
  withAgentFile(
    assets,
    sessionId,
    path,
    max,
    what,
    async (fh) => {
      const buf = await readCappedFrom(fh, max);
      if (!buf) throw overLimit(path, what);
      return buf;
    },
    hooks,
  );

/** @param {unknown} path @param {string} what */
const overLimit = (path, what) => new AgentFileError(`${path} is over the limit for ${what}.`, 'over');

/**
 * For tests: each runs at its step (after the path’s check, after the open, before the read), so a test can swap a file there.
 * @typedef {{ afterCheck?: () => unknown, afterOpen?: () => unknown, beforeRead?: () => unknown }} AgentFileHooks
 */

/**
 * Opens a file an agent named: a path in one of its folders (relative to its own), followed through
 * links, so a link can’t reach outside them. The file is opened once, checked again, and use is given what was opened,
 * so a link swapped in meanwhile isn’t followed (#780). Larger than max bytes is refused first. It’s closed once use is done.
 * A hard link to a file outside the folders is read (designs/architecture/review-media.md, “The copy”).
 * @template T
 * @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @param {unknown} path @param {number} max @param {string} what  how the error names it
 * @param {(fh: import('node:fs/promises').FileHandle, stat: import('node:fs').BigIntStats) => Promise<T>} use @param {AgentFileHooks} [hooks]
 * @returns {Promise<T>}
 */
export async function withAgentFile(assets, sessionId, path, max, what, use, hooks = {}) {
  if (typeof path !== 'string' || !path.trim()) throw new AgentFileError(`${what} needs a path to a file in your folder.`, 'no-path');
  const folders = await assets.agentFolders(sessionId);
  if (!folders.length) throw new AgentFileError(`You have no folder to read ${what} from. Send it inline instead.`, 'no-folder');
  const named = resolve(folders[0], path);
  const real = await realpath(named).catch(() => null);
  if (!real) throw new AgentFileError(`There’s no file at ${path} (${what}).`, 'missing');
  const roots = await Promise.all(folders.map((f) => realpath(f).catch(() => null)));
  if (!insideAny(roots, real)) {
    // A path in the folders that resolves outside them goes through a link there.
    const how = insideAny([...folders.map((f) => resolve(f)), ...roots], named) ? 'leads' : 'is';
    throw new AgentFileError(`${path} ${how} outside your folders, so Postbox didn’t read it (${what}).`, 'outside');
  }
  await hooks.afterCheck?.();
  const changed = () =>
    new AgentFileError(`${path} changed while Postbox read it, so Postbox didn’t read it (${what}). Try again once it’s settled.`, 'changed');
  // Node’s own message names the file’s place on this computer: the agent hears its code (#732).
  const unread = (/** @type {string} */ how, /** @type {any} */ e) =>
    e instanceof AgentFileError || typeof e?.syscall !== 'string'
      ? e
      : new AgentFileError(failedWith(`Postbox couldn’t ${how} ${path} (${what})`, e, 'Check that you can read it, then send it again.'), 'unopened');
  const fh = await open(real, OPEN_FLAGS).catch((e) => {
    throw e.code === 'ELOOP' || e.code === 'EMLINK' ? changed() : unread('open', e);
  });
  try {
    await hooks.afterOpen?.();
    const st = await fh.stat({ bigint: true });
    if (!st.isFile()) throw new AgentFileError(`${path} isn’t a file (${what}).`, 'not-file');
    if (st.size > BigInt(max)) throw overLimit(path, what);
    if (!(await stillThere(st, real, roots))) throw changed();
    await hooks.beforeRead?.();
    return await use(fh, st).catch((e) => {
      throw unread('read', e);
    });
  } finally {
    await fh.close();
  }
}

/**
 * show_app and update_app as an agent calls them over MCP (#54): code may come from codePath, a file in its folder,
 * and files names data files there for the app to read. Postbox reads both itself, under the same limits as an
 * inline call, and stores the data files with the version. Returns the call’s arguments with code filled in, and
 * the files as Postbox stored them, staged until the call settles them (stageFiles); a call can’t name stored files
 * itself.
 * @param {import('./asset-service.mjs').Assets} assets @param {string} sessionId @param {any} args
 * @returns {Promise<{ args: any, files?: AppFile[], settle?: (keep: boolean) => Promise<void> }>}
 */
export async function appFiles(assets, sessionId, args) {
  const { codePath, files: wanted, ...rest } = args ?? {};
  const out = { ...rest };
  if (codePath !== undefined) {
    if (typeof rest.code === 'string' && rest.code) throw new AgentFileError('Send code or codePath, not both.');
    // A character is at most 4 bytes, so a file within the limit in characters is within 4 times it in bytes.
    out.code = (await assets.agentFile(sessionId, codePath, LIMITS.appCode * 4, 'codePath')).toString('utf8');
    if (out.code.length > LIMITS.appCode)
      throw new AgentFileError(`${codePath} has ${out.code.length.toLocaleString('en-US')} characters; an app’s code is up to ${limitText('appCode')}.`);
  }
  if (wanted === undefined) return { args: out };
  if (!Array.isArray(wanted)) throw new AgentFileError('files is a list: [{ name?, path }].');
  if (wanted.length > LIMITS.appFiles) throw new AgentFileError(`An app carries up to ${limitText('appFiles')} data files.`);
  if (!assets.blobs) throw new AgentFileError('This Postbox can’t store files.');
  /** @type {{ name: string, buf: Buffer }[]} */
  const read = [];
  for (const f of wanted) {
    const path = typeof f === 'string' ? f : f?.path;
    const name = String((typeof f === 'object' && f?.name) || basename(String(path ?? '')));
    if (!FILE_NAME.test(name)) throw new AgentFileError(`“${name}” can’t name a file: use letters, digits and - _ . (up to 64).`);
    if (read.some((x) => x.name === name)) throw new AgentFileError(`Two files are named “${name}”.`);
    const buf = await assets.agentFile(sessionId, path, LIMITS.appFileBytes, `the file “${name}” (up to ${limitText('appFileBytes')})`);
    read.push({ name, buf });
  }
  return { args: out, ...(await stageFiles(assets.blobs, read)) };
}

/**
 * An app’s data files, every one read and checked, put in the blob store staged (#1702), as a review’s images are
 * (#780): the call’s keptIfShown keeps them once a version holds them (given.held) and removes them otherwise, so a
 * call refused at a later file, or by the tool, leaves no blob that nothing names. Here and from a host
 * (server/remote/turns-tools.mjs).
 * @param {import('./blobs.mjs').Blobs} blobs @param {{ name: string, buf: Buffer }[]} read
 * @returns {Promise<{ files: AppFile[], settle: (keep: boolean) => Promise<void> }>}
 */
export async function stageFiles(blobs, read) {
  /** @type {AppFile[]} */
  const files = [];
  /** @type {{ sha256: string, fresh: boolean }[]} */
  const puts = [];
  try {
    for (const { name, buf } of read) {
      const { sha256, size, fresh } = await blobs.put(buf, { staged: true });
      puts.push({ sha256, fresh });
      files.push({ name, sha256, size });
    }
  } catch (e) {
    // A put that failed settled its own hold (Blobs.put); the ones before it are released here.
    await blobs.settle(puts, false);
    if (e instanceof AgentFileError) throw e;
    // Node’s own message names the data folder’s place on this computer: the agent hears its code (#732).
    console.error(`Postbox couldn’t store an app’s data files: ${/** @type {any} */ (e)?.message ?? e}`);
    const full = ['ENOSPC', 'EDQUOT'].includes(/** @type {any} */ (e)?.code);
    throw new AgentFileError(
      failedWith(
        'Postbox couldn’t store the app’s data files in its data folder',
        e,
        full ? 'There isn’t room for them on Postbox’s disk; nothing was shown.' : 'Nothing was shown; try again once the person has checked that folder.',
      ),
      full ? 'no-room' : 'unkept',
    );
  }
  return { files, settle: (keep) => blobs.settle(puts, keep) };
}
