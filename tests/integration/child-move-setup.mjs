// What the tests of a temporary agent’s folder moved to another computer share (#2592): git, and a project with history
// and a change not yet committed. Moved out of child-move.test.mjs.

import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A project in `dir`, with history and a change not yet committed. @param {string} dir */
export function project(dir) {
  const repo = join(dir, 'app');
  mkdirSync(join(repo, 'web'), { recursive: true });
  run(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'web', 'a.txt'), 'one\n');
  run(repo, 'add', '-A');
  run(repo, 'commit', '-q', '-m', 'first');
  writeFileSync(join(repo, 'web', 'a.txt'), 'not committed\n');
  return repo;
}
