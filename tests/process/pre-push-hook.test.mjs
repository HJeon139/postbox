// The opt-in pre-push hook (#2569): `npm run hooks` points git at .githooks/, and .githooks/pre-push checks the commits
// a push would publish for private data (tools/scan-commits-privacy.mjs), since CI’s check comes after the push, when a
// public repository has already published them. Each case pushes to a bare repository on this disk, through real git.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const PACKED = join(ROOT, 'server', 'build-commit.txt');
const home = await mkdtemp(join(tmpdir(), 'pb-test-pre-push-'));
after(() => rm(home, { recursive: true, force: true }));
await writeFile(join(home, 'gitconfig'), '[user]\n\tname = Agent\n\temail = agent@example.com\n[init]\n\tdefaultBranch = main\n');
const env = { ...process.env, GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1' };

/** Runs git in a folder. @param {string} cwd @param {...string} args */
const git = (cwd, ...args) => {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8', timeout: 30_000 });
  if (r.error) throw r.error;
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
};

/** A clone with main pushed and the hook on. @param {string} name */
async function clone(name) {
  const dir = join(home, name);
  const bare = join(home, `${name}.git`);
  git(home, 'init', '-q', '--bare', bare);
  await mkdir(dir);
  git(dir, 'init', '-q');
  // Not server/build-commit.txt: the install test’s `npm pack` writes and removes it in this checkout while this file
  // runs, so a copy that listed it could find it gone (#2613).
  const filter = (/** @type {string} */ from) => from !== PACKED;
  for (const folder of ['tools', 'server', '.githooks']) await cp(join(ROOT, folder), join(dir, folder), { recursive: true, filter });
  git(dir, 'add', '.githooks');
  git(dir, 'commit', '-qm', 'chore: start');
  git(dir, 'remote', 'add', 'origin', bare);
  git(dir, 'push', '-q', 'origin', 'main');
  git(dir, 'config', 'core.hooksPath', '.githooks');
  return dir;
}

/** Commits a file with this text. @param {string} dir @param {string} text */
async function commit(dir, text) {
  await writeFile(join(dir, 'note.md'), text);
  git(dir, 'add', 'note.md');
  git(dir, 'commit', '-qnm', 'docs: a note');
}

const key = ['github', 'pat', 'aB3dE5fG7h'.repeat(9)].join('_');

test('#2569: a push whose commits hold a token stops, says where, and doesn’t print it, even once a later commit removes it', async () => {
  const dir = await clone('token');
  git(dir, 'checkout', '-qb', 'work');
  await commit(dir, `first\nkey ${key}\n`);
  await commit(dir, 'first\n');
  const pushed = git(dir, 'push', 'origin', 'work');
  assert.notEqual(pushed.code, 0, 'the push stops');
  assert.match(pushed.out, /note\.md: token at line 2/);
  assert.ok(!pushed.out.includes(key), 'the token isn’t printed');
  assert.equal(git(dir, 'ls-remote', 'origin', 'work').out, '', 'nothing left this computer');
});

test('#2569: a clean push goes, and so do a branch’s removal and a push with no commits of its own', async () => {
  const dir = await clone('clean');
  git(dir, 'checkout', '-qb', 'work');
  assert.equal(git(dir, 'push', 'origin', 'work').code, 0, 'a branch at main');
  await commit(dir, 'fine\n');
  assert.equal(git(dir, 'push', 'origin', 'work').code, 0, 'a clean commit');
  assert.equal(git(dir, 'push', 'origin', '--delete', 'work').code, 0, 'a removal');
});

test('#2569: a clone with no origin/main can still push, and is told its commits weren’t checked', async () => {
  const dir = await clone('bare');
  git(dir, 'checkout', '-qb', 'work');
  await commit(dir, 'fine\n');
  git(dir, 'update-ref', '-d', 'refs/remotes/origin/main');
  const pushed = git(dir, 'push', 'origin', 'work');
  assert.equal(pushed.code, 0, pushed.out);
  assert.match(pushed.out, /weren’t checked/);
});

test('#2569: every branch of a push is checked, by its own commits and not the ones checked out', async () => {
  const dir = await clone('several');
  git(dir, 'checkout', '-qb', 'clean');
  await commit(dir, 'fine\n');
  git(dir, 'checkout', '-qb', 'token', 'main');
  await commit(dir, `key ${key}\n`);
  git(dir, 'checkout', '-q', 'clean');
  assert.equal(git(dir, 'push', 'origin', 'clean').code, 0, 'the clean branch goes');
  assert.notEqual(git(dir, 'push', 'origin', 'token').code, 0, 'a branch that isn’t checked out');
  await commit(dir, 'finer\n');
  assert.notEqual(git(dir, 'push', 'origin', 'clean', 'token').code, 0, 'the second of two');
  assert.equal(git(dir, 'ls-remote', 'origin', 'token').out, '', 'nothing private left this computer');
});

test('#2569: when the check itself fails, the push goes, and nobody is told to revoke a token', async () => {
  const dir = await clone('broken');
  git(dir, 'checkout', '-qb', 'work');
  await commit(dir, 'fine\n');
  await rm(join(dir, 'tools/private-tokens.mjs'));
  const pushed = git(dir, 'push', 'origin', 'work');
  assert.equal(pushed.code, 0, pushed.out);
  assert.match(pushed.out, /weren’t checked/);
  assert.doesNotMatch(pushed.out, /revoke/);
});

test('#2569: a branch with an older scan, or none, is checked by the scan beside the hook its worktree shares', async () => {
  const dir = await clone('older');
  await symlink(join(ROOT, '.githooks'), join(home, 'shared-hooks')); // however the hook’s folder is reached
  git(dir, 'config', 'core.hooksPath', join(home, 'shared-hooks'));
  await writeFile(join(dir, 'tools', 'scan-commits-privacy.mjs'), 'console.log("note.md: token at line 1");\nprocess.exit(1);\n');
  git(dir, 'checkout', '-qb', 'work');
  await commit(dir, `key ${key}\n`);
  assert.notEqual(git(dir, 'push', 'origin', 'work').code, 0, 'the push stops');
  assert.equal(git(dir, 'ls-remote', 'origin', 'work').out, '', 'nothing left this computer');
});
