// What a temporary agent leaves that git ignores (#2594; designs/architecture/child-sessions.md, “Keeping what git
// ignores”). Its branch holds the rest, and its worktree goes as it closes, so a report, a screenshot or a log in an
// ignored folder went with it. Such files go to a folder beside the worktrees, which its parent is told of. It runs where
// the worktree is: here, or in a host’s daemon.

import { lstat, mkdir, readdir, rename } from 'node:fs/promises';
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

/**
 * The paths at or under `path` that the parent’s folder doesn’t have. One it has, such as `node_modules` after an
 * install, keeps nothing: a folder both have is read through for what only the child’s holds.
 * @param {string} dir  the worktree’s top @param {string} repo  the parent’s repository’s top @param {string} path
 * @returns {Promise<string[]>}
 */
async function newTo(dir, repo, path) {
  const theirs = await lstat(join(repo, path)).catch(() => null);
  if (!theirs) return [path];
  if (!theirs.isDirectory() || !(await lstat(join(dir, path))).isDirectory()) return [];
  const inside = await Promise.all((await readdir(join(dir, path))).map((name) => newTo(dir, repo, join(path, name))));
  return inside.flat();
}

/**
 * Moves what git ignores in a closing child’s worktree, and its parent’s folder doesn’t have, to its kept folder. Null
 * when there’s none. Throws when a file can’t be moved, so the worktree stays with it.
 * @param {Git} git @param {{ dir: string, repo: string }} place @returns {Promise<Kept | null>}
 */
export async function keepIgnored(git, { dir, repo }) {
  const fresh = [];
  for (const path of await ignoredIn(git, dir)) fresh.push(...(await newTo(dir, repo, path)));
  if (!fresh.length) return null;
  const kept = keptDir(dir);
  const names = [];
  for (const path of fresh) {
    await mkdir(dirname(join(kept, path)), { recursive: true });
    await rename(join(dir, path), join(kept, path));
    names.push((await lstat(join(kept, path))).isDirectory() ? `${path}/` : path); // a whole folder, said as one
  }
  return { dir: kept, files: names.slice(0, NAMED_FILES), more: Math.max(0, names.length - NAMED_FILES) };
}
