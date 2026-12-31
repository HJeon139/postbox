// Postbox’s plugin folder for an Antigravity turn is kept out of git status by the repository’s exclude file, found
// from the files without running git (server/adapters/agy-plugin.mjs).

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { excludePlugin } from '../server/adapters/agy-plugin.mjs';
import { excludeFile, excludeOutput } from '../server/adapters/git-exclude.mjs';
import { gitRepositoryAt } from './git-fixture.mjs';
import { tempDir } from './temp-dirs.mjs';

test('in a git repository, the plugin folder is excluded, once; elsewhere nothing is written', async () => {
  const repo = tempDir('pb-agy-git-');
  gitRepositoryAt(repo);
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '# git ls-files --others --exclude-from=.git/info/exclude');
  mkdirSync(join(repo, 'src', 'agent'), { recursive: true });
  // From a folder inside the repository, twice.
  assert.equal(await excludePlugin(join(repo, 'src', 'agent')), true);
  assert.equal(await excludePlugin(repo), true);
  const exclude = readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8');
  assert.equal(exclude.split('\n').filter((l) => l === '.agents/plugins/postbox/').length, 1);
  assert.ok(exclude.startsWith('# git ls-files'), 'what was there stays');
  assert.equal(await excludeFile(tempDir('pb-agy-plain-')), null);
});

test('a worktree’s plugin is excluded in its main repository’s exclude file', async () => {
  const root = tempDir('pb-agy-wt-');
  mkdirSync(join(root, 'main', '.git', 'worktrees', 'wt'), { recursive: true });
  writeFileSync(join(root, 'main', '.git', 'worktrees', 'wt', 'commondir'), '../..\n');
  mkdirSync(join(root, 'wt'));
  writeFileSync(join(root, 'wt', '.git'), `gitdir: ${join(root, 'main', '.git', 'worktrees', 'wt')}\n`);
  assert.equal(await excludeFile(join(root, 'wt')), join(root, 'main', '.git', 'info', 'exclude'));
});

test('#1614 two agents of a repository that start at once each keep their line in its exclude file', async () => {
  const repo = tempDir('pb-agy-both-');
  gitRepositoryAt(repo);
  await Promise.all([excludePlugin(repo), excludeOutput(repo), excludePlugin(repo), excludeOutput(repo)]);
  const lines = readFileSync(join(repo, '.git', 'info', 'exclude'), 'utf8').split('\n');
  assert.deepEqual(lines.filter((l) => /^\./.test(l)).sort(), ['.agents/plugins/postbox/', '.postbox-output/']);
});
