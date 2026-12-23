// What a temporary agent leaves that git ignores (#2594; designs/architecture/child-sessions.md, “Keeping what git
// ignores”). Its branch holds the rest, and its worktree goes as it closes, so a report, a screenshot or a log in an
// ignored folder went with it. Such files go to a folder beside the worktrees, which its parent is told of. It runs where
// the worktree is: here, or in a host’s daemon.

import { lstat, mkdir, readdir, readFile, rename, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { NAMED_FILES } from '../../../shared/remote-protocol-place.mjs';

/** @typedef {import('../../adapters/agent-worktree.mjs').Git} Git */
/** @typedef {{ dir: string, files: string[], more: number }} Kept  dir: where they are; files: the first NAMED_FILES */

/**
 * Where a child’s ignored files are kept: beside the worktrees, under its worktree’s name, which holds its conversation’s
 * id and its own name, so no other child’s is the same. @param {string} dir  its worktree
 */
export const keptDir = (dir) => join(dirname(dir), 'kept', basename(dir));

/** What git ignores in a worktree, a whole folder as one entry. @param {Git} git @param {string} dir @returns {Promise<string[]>} */
async function ignoredIn(git, dir) {
  const listed = await git(dir, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']);
  if (listed.code !== 0) throw new Error(`git couldn’t list what it ignores: ${listed.stderr.trim() || `it exited with ${listed.code}`}`);
  return listed.stdout
    .split('\0')
    .filter(Boolean)
    .map((path) => path.replace(/\/$/, ''));
}

/** The most of a file that’s read to tell whether the parent’s at the same path is the same: Postbox’s copy of the
 * folder’s saved rules is new as the worktree is made, with the same bytes. */
const SAME_BYTES = 64 * 1024;

/**
 * Whether the parent’s file at a path is the child’s: the same size, and the same time or, for a small one, the same bytes.
 * The parent’s is read through its links, as its own folder is its; the child’s isn’t, so a link of the child’s is never
 * followed out of its worktree. @param {string} mine @param {string} theirs
 */
async function same(mine, theirs) {
  const [a, b] = [await lstat(mine), await stat(theirs).catch(() => null)];
  if (!b || !a.isFile() || !b.isFile() || a.size !== b.size) return false;
  if (a.mtimeMs === b.mtimeMs) return true;
  return a.size <= SAME_BYTES && (await readFile(mine)).equals(await readFile(theirs));
}

/**
 * The files at or under `path` that the parent’s folder doesn’t have the same of. A folder is read through, a link isn’t,
 * and `node_modules` at any depth is left out, as the agents’ worktree sweep leaves it: installed packages are no one’s
 * work, and a copy of them would keep a folder that size for nothing. @param {string} dir  the worktree’s top
 * @param {string} repo  the parent’s repository’s top @param {string} path @returns {Promise<string[]>}
 */
async function newTo(dir, repo, path) {
  if (basename(path) === 'node_modules') return [];
  if ((await lstat(join(dir, path))).isDirectory()) {
    const inside = await Promise.all((await readdir(join(dir, path))).map((name) => newTo(dir, repo, join(path, name))));
    return inside.flat();
  }
  return (await same(join(dir, path), join(repo, path))) ? [] : [path];
}

/**
 * Moves what git ignores in a closing child’s worktree, and its parent’s folder doesn’t have the same of, to its kept
 * folder, which must be new, under a kept folder that isn’t a link: nothing is moved through one. Null when there’s none.
 * Throws when a file can’t be moved, so the worktree stays with the rest, and says where those it moved are.
 * @param {Git} git @param {{ dir: string, repo: string }} place @returns {Promise<Kept | null>}
 */
export async function keepIgnored(git, { dir, repo }) {
  const fresh = [];
  for (const path of await ignoredIn(git, dir)) fresh.push(...(await newTo(dir, repo, path)));
  if (!fresh.length) return null;
  const kept = keptDir(dir);
  const root = await lstat(dirname(kept)).catch(() => null);
  if (root && !root.isDirectory()) throw new Error(`${dirname(kept)} isn’t a folder, so nothing was kept there`);
  if (await lstat(kept).catch(() => null)) throw new Error(`${kept} is there already, so nothing was kept there`);
  for (const [i, path] of fresh.entries()) {
    try {
      await mkdir(dirname(join(kept, path)), { recursive: true });
      await rename(join(dir, path), join(kept, path));
    } catch (e) {
      throw new Error(`${/** @type {Error} */ (e).message}${i ? `. What it moved before that is in ${kept}` : ''}`);
    }
  }
  return { dir: kept, files: fresh.slice(0, NAMED_FILES), more: Math.max(0, fresh.length - NAMED_FILES) };
}
