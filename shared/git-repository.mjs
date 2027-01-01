// Whether a `.git` is one git reads, decided as git decides it (setup.c, is_git_directory), from the files and without
// running git. A `.git` folder holding only HEAD is the marker Postbox puts in a clone’s data folder to stop
// Antigravity’s walk for AGENTS.md there (#319, server/adapters/agy-boundary.mjs): git passes over it to the folder
// above, so every check that stands in for git passes over it too.

import { lstatSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** HEAD as git accepts it (validate_headref): a symbolic ref under refs/, or an object id. */
const HEAD = /^(ref:\s*refs\/\S+|[0-9a-f]{40}|[0-9a-f]{64})\s*$/;

/** Whether `path` is a folder. Follows links, as git’s access() does. @param {string} path */
const isFolder = (path) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

/**
 * Whether `gitDir`, a `.git` folder or a bare repository, is a repository git reads: it holds `objects/`, `refs/` and
 * a valid HEAD. A marker of HEAD alone isn’t one. @param {string} gitDir
 */
export function isRepository(gitDir) {
  if (!isFolder(join(gitDir, 'objects')) || !isFolder(join(gitDir, 'refs'))) return false;
  try {
    const head = join(gitDir, 'HEAD');
    const st = lstatSync(head);
    if (st.isSymbolicLink()) return true; // git’s old symlinked HEAD, which it checks leads under refs/
    return st.isFile() && st.size <= 4096 && HEAD.test(readFileSync(head, 'utf8'));
  } catch {
    return false;
  }
}

/**
 * Whether `dir` holds a `.git` that git stops at: a repository folder, or a file (a linked worktree’s or a
 * submodule’s, which git reads or refuses, but never walks past). A marker folder, or no `.git`, is passed over.
 * @param {string} dir
 */
export function holdsGit(dir) {
  const dotGit = join(dir, '.git');
  try {
    const st = lstatSync(dotGit);
    if (st.isFile()) return true;
  } catch {
    return false;
  }
  return isRepository(dotGit);
}

/**
 * Whether folder, or a folder above it, holds a `.git` git reads (a repository, or the file a linked worktree has),
 * passing over a marker as git does. @param {string} [folder]
 */
export function inGitRepository(folder) {
  for (let dir = folder; dir; dir = dirname(dir) === dir ? undefined : dirname(dir)) if (holdsGit(dir)) return true;
  return false;
}
