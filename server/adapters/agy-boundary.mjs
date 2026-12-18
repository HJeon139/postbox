// Where Antigravity’s walk for AGENTS.md stops, for an agent in Postbox’s data folder inside a clone (#319). agy loads
// rules from its folder up to the enclosing git root, so an agent under a clone’s data/ loaded the clone’s own
// AGENTS.md, the rules for developing Postbox. agy has no setting that bounds the walk, and ignores
// GIT_CEILING_DIRECTORIES; a `.git` folder holding only HEAD in the data folder stops it there, with the data folder’s
// own AGENTS.md still read (measured on agy 1.5.32). git doesn’t take that folder for a repository and walks past it
// to the clone, and so does every check of Postbox’s that stands in for git (shared/git-repository.mjs). Claude Code
// and Codex are bounded per turn instead (steering.mjs, codex.mjs).

import { lstat, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { inCheckoutData } from './steering.mjs';

/** The marker’s HEAD: a branch, as a fresh repository’s, though there are no objects or refs for git to read. */
export const MARKER_HEAD = 'ref: refs/heads/main\n';

/**
 * Puts the marker in the data folder when an Antigravity agent in `folder` works under a data folder inside a Postbox
 * checkout. Never touches a `.git` already there, whether a repository, a file or a link, beyond adding a missing
 * HEAD to an empty folder. A data folder in no checkout (~/.postbox), or a folder outside it, is left alone.
 * @param {string} folder  the agent’s working folder @param {string} dataDir  Postbox’s data folder
 * @returns {Promise<boolean>}  whether the data folder holds the marker or a `.git` folder that stops agy
 */
export async function boundAgyWalk(folder, dataDir) {
  if (!inCheckoutData(folder, dataDir)) return false;
  const dotGit = join(dataDir, '.git');
  const there = await lstat(dotGit).catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
  if (there && !there.isDirectory()) return false;
  if (!there) await mkdir(dotGit);
  await writeFile(join(dotGit, 'HEAD'), MARKER_HEAD, { flag: 'wx' }).catch((e) => (e.code === 'EEXIST' ? undefined : Promise.reject(e)));
  return true;
}
