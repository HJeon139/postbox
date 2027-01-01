// The repository’s own exclude file (.git/info/exclude), where Postbox keeps what it puts in an agent’s folder out of git.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { isRepository } from '../../shared/git-repository.mjs';

/**
 * The repository’s exclude file for a folder, or null outside a git repository. Read from the files, without git:
 * the nearest .git above the folder is the repository’s folder, or, in a worktree or a submodule, a file that names
 * it (“gitdir: …”). A marker folder git passes over is passed over here too (shared/git-repository.mjs, #319). A
 * worktree shares its main repository’s exclude file, which its commondir names.
 */
export async function excludeFile(cwd) {
  for (let dir = resolve(cwd); ; dir = dirname(dir)) {
    const git = join(dir, '.git');
    const pointer = await readFile(git, 'utf8').catch((e) => (e?.code === 'EISDIR' ? '' : null));
    if (pointer === '' && isRepository(git)) return join(git, 'info', 'exclude');
    const gitdir = pointer === null ? null : /^gitdir:\s*(.+)$/m.exec(pointer)?.[1]?.trim();
    if (gitdir) {
      const own = resolve(dir, gitdir);
      const common = (await readFile(join(own, 'commondir'), 'utf8').catch(() => '')).trim();
      return join(common ? resolve(own, common) : own, 'info', 'exclude');
    }
    if (dirname(dir) === dir) return null;
  }
}

/** One at a time: two agents of a repository share its file, and each would write over the other’s line. @type {Promise<any>} */
let writing = Promise.resolve();

/**
 * Adds a folder to the exclude file of the repository `cwd` is in, once, so it never shows in git status and no commit
 * takes it. False outside a repository.
 * @param {string} cwd @param {string} folder  as an exclude line names it @param {string} why  the comment above it
 * @returns {Promise<boolean>}
 */
export function excludeFolder(cwd, folder, why) {
  const adding = writing.then(() => add(cwd, `${folder}/`, why));
  writing = adding.catch(() => {});
  return adding;
}

/** @param {string} cwd @param {string} line @param {string} why */
async function add(cwd, line, why) {
  const file = await excludeFile(cwd);
  if (!file) return false;
  const text = await readFile(file, 'utf8').catch(() => '');
  if (text.split('\n').includes(line)) return true;
  await mkdir(dirname(file), { recursive: true });
  // Written beside it and renamed, so git never reads half a file.
  const tmp = `${file}.postbox-${process.pid}`;
  await writeFile(tmp, `${text}${text && !text.endsWith('\n') ? '\n' : ''}# ${why}\n${line}\n`);
  await rename(tmp, file);
  return true;
}

/** Where an agent’s long command writes its output, in the agent’s folder, as its guide says (guide-hand-off.mjs). */
export const OUTPUT_DIR = '.postbox-output';

/** Keeps that folder out of git, at any depth. @param {string} cwd */
export const excludeOutput = (cwd) => excludeFolder(cwd, OUTPUT_DIR, 'What agents’ long commands wrote, for Postbox’s agents to read');
