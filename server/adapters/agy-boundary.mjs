// Where Antigravity’s walk for AGENTS.md stops, for an agent in Postbox’s data folder inside a clone (#319): at a `.git`
// folder holding only HEAD in the data folder (measured on agy 1.5.32; designs/backends.md, “Folders”), since agy has
// no setting that bounds the walk and ignores GIT_CEILING_DIRECTORIES.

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
