import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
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
