// Which installed copies look for a release (server/update/own-updates.mjs; designs/architecture/live-update.md, “How
// it’s installed”), with real git.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { asReleased } from '../../server/update/own-updates.mjs';
import { tempDir } from '../temp-dirs.mjs';

const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
const gitIn =
  (/** @type {string} */ dir) =>
  (/** @type {string[]} */ ...args) =>
    execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env, timeout: 10_000, stdio: 'pipe' });

/** A clone of a repository with one commit on main. */
function clone() {
  const from = tempDir('pb-origin-');
  const git = gitIn(from);
  git('init', '-q', '-b', 'main');
  writeFileSync(join(from, 'a'), '1');
  git('add', 'a');
  git('commit', '-qm', 'one');
  const root = join(tempDir('pb-clone-'), 'postbox');
  git('clone', '-q', from, root);
  gitIn(root)('remote', 'set-url', 'origin', 'https://github.com/HJeon139/postbox.git');
  return { root, git: gitIn(root) };
}

test('an installed package looks, and so does a clean clone on main', async () => {
  assert.equal(await asReleased(tempDir('pb-package-')), true);
  const { root } = clone();
  assert.equal(await asReleased(root), true);
  writeFileSync(join(root, 'untracked'), '');
  assert.equal(await asReleased(root), true, 'a file git doesn’t track, such as data/, changes nothing');
});

test('a clone with a changed file, its own commits or another branch doesn’t', async () => {
  const changed = clone();
  writeFileSync(join(changed.root, 'a'), '2');
  assert.equal(await asReleased(changed.root), false);
  changed.git('commit', '-qam', 'own');
  assert.equal(await asReleased(changed.root), false);
  const branch = clone();
  branch.git('switch', '-qc', 'work');
  assert.equal(await asReleased(branch.root), false);
  const alone = clone();
  alone.git('remote', 'remove', 'origin');
  assert.equal(await asReleased(alone.root), false, 'nothing says its commits are a release’s');
});

test('one at a release’s tag looks, wherever its branch is, and at another tag doesn’t', async () => {
  const { root, git } = clone();
  git('switch', '-q', '--detach');
  assert.equal(await asReleased(root), false);
  git('tag', 'v-mine');
  assert.equal(await asReleased(root), false);
  git('tag', 'v5.93.0');
  assert.equal(await asReleased(root), true);
});

test('a fork doesn’t, whatever its main has', async () => {
  const { root, git } = clone();
  git('remote', 'set-url', 'origin', 'git@github.com:someone/postbox.git');
  assert.equal(await asReleased(root), false);
  git('remote', 'set-url', 'origin', 'git@github.com:HJeon139/postbox');
  assert.equal(await asReleased(root), true);
});

test('looking fetches nothing, so it runs no program the clone names for that', async () => {
  const { root, git } = clone();
  const ran = join(root, '..', 'ran');
  const program = join(root, '..', 'run.sh');
  writeFileSync(program, `#!/bin/sh\ntouch ${ran}\n`, { mode: 0o755 });
  git('remote', 'set-url', 'origin', join(root, '..', 'HJeon139', 'postbox'));
  git('config', 'core.repositoryFormatVersion', '1');
  git('config', 'extensions.partialClone', 'origin');
  git('config', 'remote.origin.promisor', 'true');
  git('config', 'remote.origin.uploadpack', program);
  writeFileSync(join(root, '.git', 'packed-refs'), '');
  writeFileSync(join(root, '.git', 'refs', 'remotes', 'origin', 'main'), `${'1'.repeat(40)}\n`);
  assert.equal(await asReleased(root), false);
  assert.equal(existsSync(ran), false);
});

test('looking runs nothing the clone’s config names', async () => {
  const { root, git } = clone();
  const ran = join(root, '..', 'ran');
  writeFileSync(join(root, '..', 'run.sh'), `#!/bin/sh\ntouch ${ran}\n`, { mode: 0o755 });
  git('config', 'core.fsmonitor', join(root, '..', 'run.sh'));
  git('config', 'filter.x.clean', join(root, '..', 'run.sh'));
  await asReleased(root);
  assert.equal(existsSync(ran), false);
});
