import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { observeCommit } from '../../server/remote/host/git-observation.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { commitStatus, settledIds } from '../../shared/work-local-only.mjs';

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim();

test('#718 a pushed commit whose local branch was deleted isn’t “left”; a rewritten one is, and isn’t flagged local-only', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'obs-')));
  const remote = join(root, 'remote.git');
  const work = join(root, 'work');
  git(root, 'init', '-q', '--bare', remote);
  git(root, 'init', '-q', '-b', 'main', work);
  for (const [k, v] of [
    ['user.name', 't'],
    ['user.email', 't@example.com'],
    ['commit.gpgsign', 'false'],
  ])
    git(work, 'config', k, v);
  git(work, 'remote', 'add', 'origin', remote);
  git(work, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(work, 'checkout', '-q', '-b', 'feat');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'one');
  const pushed = git(work, 'rev-parse', 'HEAD');
  git(work, 'push', '-q', 'origin', 'feat');
  git(work, 'checkout', '-q', 'main');
  git(work, 'branch', '-q', '-D', 'feat');
  assert.deepEqual(await observeCommit(runGit, work, pushed), { pushed: true, worktree: work });
  git(work, 'checkout', '-q', '-b', 'topic');
  git(work, 'commit', '-q', '--allow-empty', '-m', 'two');
  const old = git(work, 'rev-parse', 'HEAD');
  git(work, 'commit', '-q', '--allow-empty', '--amend', '-m', 'two again');
  const seen = await observeCommit(runGit, work, old);
  assert.equal(seen.left, true);
  const state = { commits: { x: seen, y: await observeCommit(runGit, work, git(work, 'rev-parse', 'HEAD')) } };
  assert.equal(commitStatus({ id: 'x', at: 0 }, state).left, true);
  const [x, y] = [{ id: 'x', kind: 'commit', branch: 'topic', at: 0 }, { id: 'y', kind: 'commit', branch: 'topic', at: 1 }]; // biome-ignore format: a pair
  assert.deepEqual([...settledIds([x, y], state)], ['x']);
});

test('#718 a partial clone isn’t made to fetch a commit it lacks: its state is unknown and nothing is written', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'obs-partial-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [source, clone] = [join(root, 'source'), join(root, 'clone')];
  git(root, 'init', '-q', '-b', 'main', source);
  git(source, 'config', 'uploadpack.allowFilter', 'true');
  git(source, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  git(source, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base');
  git(root, 'clone', '-q', '--filter=blob:none', `file://${source}`, clone);
  git(source, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'only there');
  const missing = git(source, 'rev-parse', 'HEAD');
  assert.deepEqual(await observeCommit(runGit, clone, missing), { pushed: null, worktree: clone });
  assert.deepEqual(await observeCommit(runGit, clone, missing.slice(0, 12)), { pushed: null, worktree: clone });
  const present = () => execFileSync('git', ['cat-file', '-e', missing], { cwd: clone, stdio: 'ignore', env: { ...process.env, GIT_NO_LAZY_FETCH: '1' } });
  assert.throws(present, { status: 1 }, 'the commit wasn’t fetched into the clone');
});

test('#718 a branch read git refuses leaves the commit’s state unknown, not “left”', async () => {
  const sha = 'a'.repeat(40);
  const refuses = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) =>
    args[0] === 'branch' ? { code: 129, stdout: '', stderr: 'error: no such commit' } : { code: 0, stdout: `${sha}\n`, stderr: '' };
  assert.deepEqual(await observeCommit(/** @type {any} */ (refuses), '/work', sha), { pushed: null, worktree: '/work' });
  assert.deepEqual(await observeCommit(/** @type {any} */ (refuses), '/work', sha.slice(0, 7)), { pushed: null, worktree: '/work' });
});

test('#718 a whole commit ID is read with one git command, and a short one is made whole first', async () => {
  const sha = 'b'.repeat(40);
  /** @type {string[][]} */ const asked = [];
  const answers = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) => {
    asked.push(args);
    return { code: 0, stdout: args[0] === 'branch' ? 'refs/remotes/origin/main\n' : `${sha}\n`, stderr: '' };
  };
  assert.deepEqual(await observeCommit(/** @type {any} */ (answers), '/work', sha), { pushed: true, worktree: '/work' });
  assert.equal(asked.map((args) => args[0]).join(' '), 'branch');
  asked.length = 0;
  assert.deepEqual(await observeCommit(/** @type {any} */ (answers), '/work', sha.slice(0, 9)), { pushed: true, worktree: '/work' });
  assert.equal(asked.map((args) => args[0]).join(' '), 'rev-parse branch');
});
