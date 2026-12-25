// What a temporary agent leaves that git ignores (#2594; designs/architecture/child-sessions.md, “Keeping what git
// ignores”). Its branch holds the rest, and its worktree goes as it closes, so a report, a screenshot or a log in an
// ignored folder went with it. Such files go to a folder beside the worktrees, which its parent is told of. It runs where
// the worktree is: here, or in a host’s daemon.

import { lstat, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { CONVERSATION_RE, NAMED_FILES } from '../../../shared/remote-protocol-place.mjs';
import { LOCAL_SETTINGS } from './local-settings.mjs';

/** @typedef {import('../../adapters/agent-worktree.mjs').Git} Git */
/** @typedef {{ dir: string, files: string[], more: number }} Kept  dir: where they are; files: the first NAMED_FILES */

/**
 * Where a child’s ignored files are kept: beside the worktrees, under its worktree’s name, which holds its conversation’s
 * id and its own name, so no other child’s is the same. @param {string} dir  its worktree
 */
export const keptDir = (dir) => join(dirname(dir), 'kept', basename(dir));

/**
 * What git ignores in a worktree, a whole folder as one entry. A folder that holds only what git ignores is listed with
 * what’s in it too, which reading the folder covers, so those go. @param {Git} git @param {string} dir @returns {Promise<string[]>}
 */
async function ignoredIn(git, dir) {
  const listed = await git(dir, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
  if (listed.code !== 0) throw new Error(`git couldn’t list what it ignores: ${listed.stderr.trim() || `it exited with ${listed.code}`}`);
  const paths = listed.stdout.split('\0').filter(Boolean);
  const folders = new Set(paths.filter((path) => path.endsWith('/')));
  const under = (/** @type {string} */ path) => {
    for (let at = path.indexOf('/'); at > 0 && at < path.length - 1; at = path.indexOf('/', at + 1)) if (folders.has(path.slice(0, at + 1))) return true;
    return false;
  };
  return paths.filter((path) => !under(path)).map((path) => path.replace(/\/$/, ''));
}

/** The most of a file that’s read to tell whether the parent’s at the same path is the same: Postbox’s copy of the
 * folder’s saved rules is new as the worktree is made, with the same bytes. */
const SAME_BYTES = 64 * 1024;

/**
 * Whether the parent’s file at a path is the child’s: the same size, and the same time or, for a small one, the same bytes.
 * The parent’s is read through its links, as its own folder is its; the child’s isn’t, so a link of the child’s is never
 * followed out of its worktree. @param {string} mine @param {string | null} theirs  null for none to compare with
 */
async function same(mine, theirs) {
  if (theirs === null) return false;
  const [a, b] = [await lstat(mine), await stat(theirs).catch(() => null)];
  if (!b || !a.isFile() || !b.isFile() || a.size !== b.size) return false;
  if (a.mtimeMs === b.mtimeMs) return true;
  return a.size <= SAME_BYTES && (await readFile(mine)).equals(await readFile(theirs));
}

/** How many entries of a folder are compared at once. */
const AT_ONCE = 16;

/**
 * What a child on another computer has that Postbox wrote as its worktree was made: the copies of its parent’s saved
 * rules, at its worktree’s top and in its folder (child-bundle.mjs), edited or not. @param {string} prefix  its folder in it
 */
const rulesCopies = (prefix) => {
  const written = new Set([LOCAL_SETTINGS, join(prefix, LOCAL_SETTINGS)]);
  return (/** @type {string} */ path) => written.has(path);
};

/** @typedef {{ dir: string, repo: string | null, skip: (path: string) => boolean }} Compare  repo: null for none to compare with */

/**
 * Whether a folder holds a `node_modules` folder, or a file `skip` leaves out, anywhere in it, read one folder at a time
 * and never through a link. @param {Compare} c @param {string} path
 */
async function holdsLeftOut(c, path) {
  for (const e of await readdir(join(c.dir, path), { withFileTypes: true })) {
    const own = join(path, e.name);
    if (e.isFile() && c.skip(own)) return true;
    if (!e.isDirectory()) continue;
    if (e.name === 'node_modules' || (await holdsLeftOut(c, own))) return true;
  }
  return false;
}

/** Whether a folder holds anything but folders, at any depth: read until the first, never through a link. @param {string} at */
async function holdsFile(at) {
  for (const e of await readdir(at, { withFileTypes: true })) if (!e.isDirectory() || (await holdsFile(join(at, e.name)))) return true;
  return false;
}

/**
 * What at or under `path` the parent’s folder doesn’t have the same of: a folder it lacks whole, as one entry and one
 * move, unless it holds installed packages; else each file. A folder is read through, one entry at a time, a link isn’t,
 * and `node_modules` at any depth is left out (child-sessions.md, “Keeping what git ignores”). Adds to `out`, so a large tree makes no list per
 * folder. @param {Compare} c @param {string} path @param {string[]} out
 */
async function newTo(c, path, out) {
  if (basename(path) === 'node_modules' || c.skip(path)) return;
  const at = join(c.dir, path);
  const theirs = c.repo === null ? null : join(c.repo, path);
  if (!(await lstat(at)).isDirectory()) {
    if (!(await same(at, theirs))) out.push(path);
    return;
  }
  if (!(await holdsFile(at))) return; // an empty folder, such as one Postbox made for its folder, holds nothing of it
  if (!(theirs && (await stat(theirs).catch(() => null))) && !(await holdsLeftOut(c, path))) return void out.push(path);
  const names = await readdir(at);
  // A few at a time: one at a time is slow over many files both have, and all at once holds a list of each in memory.
  for (let i = 0; i < names.length; i += AT_ONCE) {
    const parts = await Promise.all(
      names.slice(i, i + AT_ONCE).map(async (name) => {
        /** @type {string[]} */
        const part = [];
        await newTo(c, join(path, name), part);
        return part;
      }),
    );
    for (const part of parts) out.push(...part);
  }
}

/**
 * Moves what git ignores in a closing child’s worktree, and its parent’s folder doesn’t have the same of, to its kept
 * folder, made new here, under a kept folder that isn’t a link: nothing is moved through one. Null when there’s none.
 * Throws when a file can’t be moved, so the worktree stays with the rest, and says where those it moved are. One whose
 * repository is a cache, on another computer than its parent, has no parent’s folder to compare with: all it leaves is
 * its own, but for the rules copies Postbox wrote. @param {Git} git @param {{ dir: string, repo: string, folder: string }} place
 * @param {boolean} [fromCache] @returns {Promise<Kept | null>}
 */
export async function keepIgnored(git, { dir, repo, folder }, fromCache = false) {
  /** @type {Compare} */
  const c = fromCache ? { dir, repo: null, skip: rulesCopies(relative(dir, folder)) } : { dir, repo, skip: () => false };
  /** @type {string[]} */
  const fresh = [];
  for (const path of await ignoredIn(git, dir)) await newTo(c, path, fresh);
  if (!fresh.length) return null;
  const kept = keptDir(dir);
  await mkdir(dirname(kept), { recursive: true });
  if (!(await lstat(dirname(kept))).isDirectory()) throw new Error(`${dirname(kept)} isn’t a folder, so nothing was kept there`);
  // Made here, or refused: one there already, perhaps a link, is never written into.
  await mkdir(kept).catch((/** @type {any} */ e) => {
    throw new Error(e.code === 'EEXIST' ? `${kept} is there already, so nothing was kept there` : e.message);
  });
  const names = [];
  for (const path of fresh) {
    try {
      await mkdir(dirname(join(kept, path)), { recursive: true });
      await rename(join(dir, path), join(kept, path));
      names.push((await lstat(join(kept, path))).isDirectory() ? `${path}/` : path); // a whole folder, said as one
    } catch (e) {
      throw new Error(`${/** @type {Error} */ (e).message}${names.length ? `. What it moved before that is in ${kept}` : ''}`);
    }
  }
  return { dir: kept, files: names.slice(0, NAMED_FILES), more: Math.max(0, names.length - NAMED_FILES) };
}

/** Whether a kept folder is of the conversation `is` says it is of: its name is `<conversation>-<name>`. @param {string} name @param {(id: string) => boolean} is */
export function ofConversation(name, is) {
  for (let at = name.indexOf('-'); at > 0; at = name.indexOf('-', at + 1)) if (is(name.slice(0, at))) return true;
  return false;
}

/**
 * Removes the kept folders in `root` that `goes` names, here or on a host (child-kept.mjs, daemon-place.mjs). A link is
 * removed, never followed, and a root that’s a link is left alone. @param {string} root @param {(name: string) => boolean} goes
 */
export async function removeKept(root, goes) {
  if (!(await lstat(root).catch(() => null))?.isDirectory()) return; // none yet, or a link Postbox didn’t make
  for (const name of await readdir(root)) if (goes(name)) await rm(join(root, name), { recursive: true, force: true });
}

/**
 * A conversation is deleted: its temporary agents’ kept folders in `root` go. Only by a conversation’s own id, here and on
 * a host alike, so no other name can match more folders. @param {string} root @param {string} conversation
 */
export async function dropKeptIn(root, conversation) {
  if (!CONVERSATION_RE.test(conversation)) throw new Error(`${conversation} isn’t a conversation’s id, so no kept folder was removed`);
  await removeKept(root, (name) => ofConversation(name, (id) => id === conversation));
}
