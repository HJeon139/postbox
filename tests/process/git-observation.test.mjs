import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { observeCommit, observeCommits } from '../../server/remote/host/git-observation.mjs';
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

test('#718 a walk git refuses leaves the commit’s state unknown, not “left”', async () => {
  const sha = 'a'.repeat(40);
  const refuses = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) =>
    args[0] === 'rev-list' ? { code: 128, stdout: '', stderr: 'fatal: revision walk setup failed' } : { code: 0, stdout: `${sha}\n`, stderr: '' };
  assert.deepEqual(await observeCommit(/** @type {any} */ (refuses), '/work', sha), { pushed: null, worktree: '/work' });
  assert.deepEqual(await observeCommit(/** @type {any} */ (refuses), '/work', sha.slice(0, 7)), { pushed: null, worktree: '/work' });
});

test('#718 a whole pushed commit ID is read with one git command, and a short one is made whole first', async () => {
  const sha = 'b'.repeat(40);
  /** @type {string[][]} */ const asked = [];
  const answers = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) => {
    asked.push(args);
    return { code: 0, stdout: args[0] === 'rev-list' ? '' : `${sha}\n`, stderr: '' };
  };
  assert.deepEqual(await observeCommit(/** @type {any} */ (answers), '/work', sha), { pushed: true, worktree: '/work' });
  assert.equal(asked.map((args) => args[0]).join(' '), 'rev-list');
  asked.length = 0;
  assert.deepEqual(await observeCommit(/** @type {any} */ (answers), '/work', sha.slice(0, 9)), { pushed: true, worktree: '/work' });
  assert.equal(asked.map((args) => args[0]).join(' '), 'rev-parse rev-list');
});

test('#2823 many commits are read with three git commands, and each answer is the one observeCommit gives', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'obs-many-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const [remote, work] = [join(root, 'remote.git'), join(root, 'work')];
  git(root, 'init', '-q', '--bare', remote);
  git(root, 'init', '-q', '-b', 'main', work);
  const commit = (/** @type {string} */ m) => {
    git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', m);
    return git(work, 'rev-parse', 'HEAD');
  };
  git(work, 'remote', 'add', 'origin', remote);
  const pushed = commit('pushed');
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'checkout', '-q', '-b', 'merged');
  const merged = commit('merged, its local branch deleted');
  git(work, 'push', '-q', 'origin', 'merged');
  git(work, 'checkout', '-q', '-b', 'topic', 'main');
  const local = commit('local');
  const amended = commit('amended away');
  git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '--amend', '-m', 'amended');
  git(work, 'branch', '-q', '-D', 'merged');
  git(work, 'checkout', '-q', '--detach');
  const detached = commit('on the detached head');
  const shas = [pushed, merged, local, amended, detached, 'c'.repeat(40), local.slice(0, 9)];
  const each = Object.fromEntries(await Promise.all(shas.map(async (sha) => [sha, await observeCommit(runGit, work, sha)])));
  assert.deepEqual(Object.fromEntries(await observeCommits(runGit, work, shas)), each);
  assert.deepEqual(
    [pushed, merged, local, amended, detached].map((sha) => [each[sha].pushed, Boolean(each[sha].left)]),
    [
      [true, false],
      [true, false],
      [false, false],
      [false, true],
      [false, false],
    ],
  );
  /** @type {string[][]} */ const asked = [];
  const counted = (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {any} */ opts) => {
    asked.push(args);
    return runGit(cwd, args, opts);
  };
  await observeCommits(/** @type {any} */ (counted), work, [pushed, merged, local, amended, detached]);
  assert.equal(asked.length, 3, 'three reads for the batch, none a commit');
});

test('#2852 an unborn HEAD holds nothing, and doesn’t make a commit’s state unknown', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'obs-unborn-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  git(root, 'init', '-q', '-b', 'main', work);
  git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'on main');
  const sha = git(work, 'rev-parse', 'HEAD');
  git(work, 'symbolic-ref', 'HEAD', 'refs/heads/unborn');
  assert.deepEqual(await observeCommit(runGit, work, sha), { pushed: false, worktree: work });
  assert.deepEqual(Object.fromEntries(await observeCommits(runGit, work, [sha])), { [sha]: { pushed: false, worktree: work } });
});

test('#2823 a commit whose object goes between the batch’s reads is unknown, never pushed', async () => {
  const sha = 'a'.repeat(40);
  // Git as it answers once the object is pruned just after the read that found it.
  const vanishing = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) => {
    if (args.includes('--no-walk')) return { code: 0, stdout: `${sha}\n`, stderr: '' };
    if (args.includes('--ignore-missing')) return { code: 0, stdout: '', stderr: '' };
    return { code: 128, stdout: '', stderr: `fatal: bad object ${sha}` };
  };
  const states = await observeCommits(vanishing, '/work', [sha]);
  assert.deepEqual(states.get(sha), { pushed: null, worktree: '/work' });
});
