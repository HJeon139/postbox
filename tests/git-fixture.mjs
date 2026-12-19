// A `.git` folder git reads as a repository, laid out as `git init` makes it, without running git: HEAD, objects/ and
// refs/. A folder without them is the #319 marker, which git and Postbox pass over (shared/git-repository.mjs).

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Makes `dir/.git` a repository’s folder, and returns its path. @param {string} dir */
export function gitRepositoryAt(dir) {
  const dotGit = join(dir, '.git');
  for (const d of ['objects', 'refs/heads', 'hooks', 'info']) mkdirSync(join(dotGit, d), { recursive: true });
  writeFileSync(join(dotGit, 'HEAD'), 'ref: refs/heads/main\n');
  return dotGit;
}
