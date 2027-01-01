// A tree whose list of files is longer than git’s output buffer holds (#2592; designs/architecture/child-sessions.md,
// “On another computer”): what reads every file’s name reads it as git lists it, so a large project still moves.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { refuseSetupLookalikes, withoutSetups } from '../../server/remote/host/child-setups.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { git } from './child-bundle-setup.mjs';

const g = (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {string} */ input = '') =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, input, encoding: 'utf8', maxBuffer: 1 << 30 }).trim();

test('#2592 a tree whose names run past 16 MiB is read in full, for its lookalikes and its setups', async () => {
  const repo = join(tempDir('pblarge-'), 'r');
  mkdirSync(repo);
  g(repo, ['init', '-q']);
  const blob = g(repo, ['hash-object', '-w', '--stdin'], 'x\n');
  const deep = ['a', 'b', 'c', 'd'].map((c) => c.repeat(240)).join('/');
  // 20,000 files of about 1 KiB of path each: over 16 MiB of names, with nothing on disk but the index.
  const lines = Array.from({ length: 20_000 }, (_, i) => `100644 ${blob}\t${deep}/${i}`);
  g(repo, ['update-index', '--add', '--index-info'], `${lines.join('\n')}\n`);
  const base = g(repo, ['commit-tree', g(repo, ['write-tree']), '-m', 'large']);
  await refuseSetupLookalikes(git, repo, base);
  g(repo, ['update-index', '--add', '--cacheinfo', `100644,${blob},.mcp.json`]);
  const head = g(repo, ['commit-tree', g(repo, ['write-tree']), '-p', base, '-m', 'a setup']);
  const { dropped } = await withoutSetups(git, repo, base, head);
  assert.deepEqual(dropped, ['.mcp.json']);
});
