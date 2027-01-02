// The copy of the store’s files an update can go back to (designs/architecture/live-update.md, “Going back by itself”).
// Renaming it from `before-update` to `before-update.done` is the one step that decides: until then every start puts the
// copy back, and from then on none can. Each step is synced before the next. Whoever calls holds the folder’s lock.

import {
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { LOCK, STARTER_LOCK } from '../home.mjs';
import { FORMAT_FILE } from '../store-format.mjs';

const COPY = 'before-update';
const PART = `${COPY}.part`;
const DONE = `${COPY}.done`;
/** In the copy: which two builds it is between, with the names of the files, and the files. */
const UPDATE = 'update.json';
const FILES = 'files';

/**
 * The two builds an update is between.
 * @typedef {{ version: string, folder: string }} Build
 * @typedef {{ from: Build, to: Build, by?: string }} Update  by: the installed copy that asked for it, whose record it may change
 */

/** Syncs a file, or a folder’s names. @param {string} path */
export function sync(path) {
  const fd = openSync(path, 'r');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

/** The store’s own entries at the top of the data folder: the locks and the copy aren’t its. @param {string} dataDir */
const entries = (dataDir) => readdirSync(dataDir, { withFileTypes: true }).filter((e) => ![LOCK, STARTER_LOCK, COPY].some((name) => e.name.startsWith(name)));

/** The names of the store’s files. A link to one throws, since going back would put a file in its place. @param {string} dataDir */
function storeFiles(dataDir) {
  const found = entries(dataDir);
  for (const { name } of found.filter((e) => e.isSymbolicLink()))
    if (!statSync(join(dataDir, name), { throwIfNoEntry: false })?.isDirectory())
      throw new Error(`${name} is a link, which going back would replace with a file`);
  return found.filter((e) => e.isFile()).map((e) => e.name);
}

/**
 * Copies every file at the top of the data folder. A copy has its name only once it’s whole and synced.
 * @param {string} dataDir @param {Update} update @param {(step: string) => unknown} [after]  tests stop there
 */
export async function copyStore(dataDir, update, after = () => {}) {
  const part = join(dataDir, PART);
  rmSync(part, { recursive: true, force: true });
  try {
    mkdirSync(join(part, FILES), { recursive: true, mode: 0o700 });
    const names = storeFiles(dataDir);
    for (const name of names) {
      copyFileSync(join(dataDir, name), join(part, FILES, name), constants.COPYFILE_FICLONE);
      sync(join(part, FILES, name));
    }
    writeFileSync(join(part, UPDATE), JSON.stringify({ ...update, files: names }));
    for (const path of [join(part, UPDATE), join(part, FILES), part]) sync(path);
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw e;
  }
  await after('copied');
  renameSync(part, join(dataDir, COPY));
  sync(dataDir);
}

/**
 * Whether nobody but the copy’s two builds has used the folder since: each start writes its own version in format.json.
 * One that’s missing or can’t be read names no other. @param {string} dataDir @param {Update} update
 */
function onlyTheirs(dataDir, { from, to }) {
  let version;
  try {
    version = JSON.parse(readFileSync(join(dataDir, FORMAT_FILE), 'utf8'))?.version;
  } catch {
    // names no version
  }
  return version === undefined || version === from.version || version === to.version;
}

/**
 * Puts the copy’s files back, and removes the files added beside them. They are moved, so a full disk can’t stop it, and
 * the copy keeps its name: a stop midway is put right by running it again. @param {string} dataDir @param {string[]} names
 */
function putBack(dataDir, names) {
  const files = join(dataDir, COPY, FILES);
  for (const entry of entries(dataDir)) if (entry.isFile() && !names.includes(entry.name)) rmSync(join(dataDir, entry.name));
  for (const name of readdirSync(files)) renameSync(join(files, name), join(dataDir, name));
  sync(dataDir);
}

/** What the copy is of. @param {string} dataDir @returns {Update & { files: string[] }} */
function updateIn(dataDir) {
  const copy = join(dataDir, COPY);
  try {
    const { from, to, by, files } = JSON.parse(readFileSync(join(copy, UPDATE), 'utf8'));
    if (!from?.version || !to?.version || !Array.isArray(files)) throw new Error(`${UPDATE} doesn’t say what it’s a copy of`);
    if (!existsSync(join(copy, FILES))) throw new Error(`it has no ${FILES} folder`);
    return { from, to, by, files };
  } catch (e) {
    const why = e instanceof Error ? e.message : e;
    throw new Error(
      `Postbox didn’t start: an update left a copy of your conversations’ files in ${copy}, and Postbox can’t read it (${why}). Your conversations are as they were when it stopped. To start with them, take ${copy} and move it out of the data folder.`,
      { cause: e },
    );
  }
}

/**
 * Settles what an update left, before anything opens the folder: a copy that isn’t whole, or was let go, is deleted, and
 * any other is put back, unless a third build has used the folder since. Returns which update the copy was of, or null
 * with none. Its name is still there, for the caller to let go.
 * @param {string} dataDir @returns {(Update & { putBack: boolean }) | null}
 */
export function settleCopy(dataDir) {
  for (const name of [PART, DONE]) rmSync(join(dataDir, name), { recursive: true, force: true });
  if (!existsSync(join(dataDir, COPY))) return null;
  const { files, ...update } = updateIn(dataDir);
  const theirs = onlyTheirs(dataDir, update);
  if (theirs) putBack(dataDir, files);
  return { ...update, putBack: theirs };
}

/** The deciding step: once this returns, no start puts the copy back. If it can’t be made sure of, it’s undone and throws. @param {string} dataDir */
export function letGo(dataDir) {
  renameSync(join(dataDir, COPY), join(dataDir, DONE));
  try {
    sync(dataDir);
  } catch (e) {
    renameSync(join(dataDir, DONE), join(dataDir, COPY));
    throw e;
  }
}

/** Deletes a copy that was let go. One that can’t be deleted now goes at the next start. @param {string} dataDir */
export function forget(dataDir) {
  try {
    rmSync(join(dataDir, DONE), { recursive: true, force: true });
  } catch {
    // settleCopy deletes it
  }
}

/** For a Postbox with no starter, holding the folder’s lock: what an update left is settled, and the copy let go. @param {string} dataDir */
export function settleAlone(dataDir) {
  if (!settleCopy(dataDir)) return;
  letGo(dataDir);
  forget(dataDir);
}
