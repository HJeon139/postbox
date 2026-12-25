// Where Postbox wrote each Antigravity turn’s plugin, so a start after a crash removes a plugin a killed turn left,
// while it’s still the one that turn wrote (#314; designs/backends.md, “The Antigravity CLI”, its “After a crash”).

import { createHash } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { POSTBOX_SERVER } from './setup.mjs';

/** Where the plugin goes in the agent’s folder. */
export const PLUGIN_DIR = join('.agents', 'plugins', POSTBOX_SERVER);
/** All that Postbox writes in it (agyPlugin, agy-plugin.mjs). */
const PLUGIN_FILES = new Set(['plugin.json', 'mcp_config.json', 'hooks.json', 'rules', join('rules', 'AGENTS.md')]);

const FILE = 'agy-plugins.json';
/** The record, beside the work root. @param {string} root  the work root */
const recordIn = (root) => join(dirname(root), FILE);
/** The hash a note keeps of a plugin’s mcp_config.json. @param {string} text */
export const configHash = (text) => createHash('sha256').update(text).digest('hex');

/** @typedef {{ dir: string, sha256: string }} Note */

/** Per work root, the last change to its record, so turns in different folders change it one at a time. */
const chains = new Map();

/** Changes the record: written beside it and renamed, so a crash never leaves half of it. */
function change(/** @type {string} */ root, /** @type {(notes: Note[]) => Note[]} */ fn) {
  const next = (chains.get(root) ?? Promise.resolve()).then(async () => {
    const after = fn(await noted(root));
    await mkdir(dirname(root), { recursive: true });
    const tmp = `${recordIn(root)}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(after)}\n`);
    await rename(tmp, recordIn(root));
  });
  chains.set(
    root,
    next.catch(() => {}),
  );
  return next;
}

/** The plugins noted, or none for a record that’s missing or can’t be read. @param {string} root @returns {Promise<Note[]>} */
async function noted(root) {
  try {
    const notes = JSON.parse(await readFile(recordIn(root), 'utf8'));
    return Array.isArray(notes) ? notes.filter((n) => typeof n?.dir === 'string' && typeof n?.sha256 === 'string') : [];
  } catch {
    return [];
  }
}

/** Notes a plugin folder before it’s written. @param {string} root @param {string} dir @param {string} sha256  configHash of its mcp_config.json */
export const notePlugin = (root, dir, sha256) => change(root, (notes) => [...notes.filter((n) => n.dir !== resolve(dir)), { dir: resolve(dir), sha256 }]);

/** Drops a plugin folder’s note. @param {string} root @param {string} dir */
export const dropPlugin = (root, dir) => change(root, (notes) => notes.filter((n) => n.dir !== resolve(dir)));

/** Whether .agents or .agents/plugins, above a plugin folder, is a link. @param {string} dir */
async function linkAbove(dir) {
  for (const up of [dirname(dir), dirname(dirname(dir))]) if ((await lstat(up).catch(() => null))?.isSymbolicLink()) return true;
  return false;
}

/** Whether a path is gone: only a missing one is, not one that can’t be looked at. @param {string} path */
const gone = (path) =>
  lstat(path).then(
    () => false,
    (/** @type {any} */ e) => e?.code === 'ENOENT',
  );

/**
 * Why a turn mustn’t write its plugin at `dir`, or null. A link at the plugin’s folder or a folder above it would lead
 * the write, and the removal as the turn ends, into another folder. A folder already there that the work root’s record
 * doesn’t note isn’t Postbox’s: the person’s own plugin of that name.
 * @param {string} dir @param {string | null} root
 */
export async function writeRefusal(dir, root) {
  if ((await linkAbove(dir)) || (await lstat(dir).catch(() => null))?.isSymbolicLink()) return 'a link stands where its folders go';
  if (await gone(dir)) return null;
  const ours = root !== null && (await noted(root)).some((n) => n.dir === resolve(dir));
  return ours ? null : 'a folder of that name is already there that Postbox didn’t note (delete it if an earlier Postbox left it)';
}

/**
 * Removes a plugin folder, and the folders above it that held only it; says whether it’s gone, or 'link' when it was
 * left for a link above it, which could lead anywhere. The one removal both a turn and the sweep make.
 * @param {string} dir @returns {Promise<boolean | 'link'>}
 */
export async function removePluginFolder(dir) {
  if (await linkAbove(dir)) return 'link';
  await rm(dir, { recursive: true, force: true });
  for (const up of [dirname(dir), dirname(dirname(dir))]) await rmdir(up).catch(() => {});
  return gone(dir);
}

/** The most a plugin’s mcp_config.json runs to: one server and its URL, well under this. */
const MOST = 64 * 1024;

/**
 * Whether the folder is still the plugin noted, by its mcp_config.json. Read only when that’s a regular file of a sane
 * size, never a link, a FIFO or a device: a read of one could hang Postbox’s start, or never end. @param {Note} note
 */
async function stillOurs(note) {
  const config = join(note.dir, 'mcp_config.json');
  const st = await lstat(config).catch(() => null);
  if (!st?.isFile() || st.size > MOST) return false;
  // A FIFO swapped in between the lstat and the read would still block; that needs a live writer in the agent’s folder
  // as Postbox starts, and isn’t guarded.
  return readFile(config, 'utf8').then(
    (text) => configHash(text) === note.sha256,
    () => false,
  );
}

/** Whether a folder is a plugin this work root’s Postbox wrote and noted, unchanged since. @param {string} root @param {string} dir */
export async function isOurPlugin(root, dir) {
  const note = (await noted(root)).find((n) => n.dir === resolve(dir));
  return Boolean(note && (await stillOurs(note)) && (await readdir(dir, { recursive: true })).every((name) => PLUGIN_FILES.has(name)));
}

/**
 * Removes every plugin still noted, as Postbox starts, that is still the one its turn wrote. Only a path that ends in
 * the plugin’s own folder is removed, so a record edited by hand can’t point the removal elsewhere. A plugin that
 * couldn’t be removed is logged and stays noted for the next start; one that isn’t the noted plugin, or has a link
 * above it, is left as it is and its note dropped. @param {string} root
 */
export async function sweepAgyPlugins(root) {
  const notes = await noted(root);
  if (!notes.length) return;
  /** @type {Note[]} */
  const left = [];
  for (const note of notes) {
    if (!note.dir.endsWith(sep + PLUGIN_DIR) || (await gone(note.dir)) || !(await stillOurs(note))) continue;
    const removed = await removePluginFolder(note.dir).catch(() => false);
    if (removed === 'link') console.error(`Postbox left ${note.dir} as it is: a link stands where the Antigravity plugin’s folders go.`);
    if (removed) continue;
    console.error(
      `Postbox couldn’t remove the Antigravity plugin a stopped turn left at ${note.dir}. It tries again at the next start; you can delete that folder yourself.`,
    );
    left.push(note);
  }
  await change(root, () => left).catch((e) =>
    console.error(
      `Postbox couldn’t update ${recordIn(root)} (${e instanceof Error ? e.message : e}). Check that Postbox can write to its data folder; it tries again at the next start.`,
    ),
  );
}
