// The workspace of a UAT room on this repository (tools/uat/repo-room.mjs), made with real git from a small clone.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { seedRepo } from '../../tools/uat/repo-room.mjs';
import { tempDir } from '../temp-dirs.mjs';

const git = (cwd, ...args) => {
  const out = spawnSync('git', ['-C', cwd, '-c', 'user.name=A', '-c', 'user.email=a@example.com', ...args], { encoding: 'utf8' });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.trim();
};

test('the workspace is origin’s main with no remote, and git sees neither the issue nor the packages', () => {
  const root = tempDir('pb-repo-root-');
  git(root, 'init', '-q', '-b', 'work');
  writeFileSync(join(root, 'a.txt'), 'main');
  git(root, 'add', '.');
  git(root, 'commit', '-qm', 'on main');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(join(root, 'a.txt'), 'the branch of whoever runs it');
  git(root, 'commit', '-qam', 'not on main');
  mkdirSync(join(root, 'node_modules', 'dep'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'dep', 'index.js'), '1');

  const workspace = join(tempDir('pb-repo-room-'), 'workspace');
  mkdirSync(workspace);
  git(workspace, 'init', '-q');
  seedRepo(workspace, 7, root, (number) => ({ number, title: 'Slow', body: 'It’s slow.', comments: [] }));

  assert.equal(readFileSync(join(workspace, 'a.txt'), 'utf8'), 'main');
  assert.equal(git(workspace, 'log', '--all', '--format=%s'), 'on main');
  assert.equal(git(workspace, 'branch', '--show-current'), 'main');
  assert.equal(git(workspace, 'remote'), '');
  assert.equal(git(workspace, 'status', '--porcelain'), '');
  assert.match(readFileSync(join(workspace, 'ISSUE.md'), 'utf8'), /^# #7 Slow/);
  assert.equal(readFileSync(join(workspace, 'node_modules', 'dep', 'index.js'), 'utf8'), '1');
});
