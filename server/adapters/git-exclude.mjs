// The repository’s own exclude file (.git/info/exclude), where Postbox keeps what it puts in an agent’s folder out of git.

import { readFile } from 'node:fs/promises';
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
