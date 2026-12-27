import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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

test('#718 a branch read or a walk git refuses leaves the commit’s state unknown, not “left”', async () => {
  const sha = 'a'.repeat(40);
  const refuses = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) =>
    args[0] === 'branch' ? { code: 129, stdout: '', stderr: 'error: no such commit' } : { code: 0, stdout: `${sha}\n`, stderr: '' };
  assert.deepEqual(await observeCommit(/** @type {any} */ (refuses), '/work', sha), { pushed: null, worktree: '/work' });
  assert.deepEqual(await observeCommit(/** @type {any} */ (refuses), '/work', sha.slice(0, 7)), { pushed: null, worktree: '/work' });
  const walkFails = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) =>
    args[0] === 'rev-list'
      ? { code: 128, stdout: '', stderr: 'fatal: Failed to traverse parents' }
      : { code: 0, stdout: `${'d'.repeat(40)} refs/remotes/origin/main\n`, stderr: '' };
  assert.deepEqual(await observeCommit(/** @type {any} */ (walkFails), '/work', sha), { pushed: null, worktree: '/work' });
});

test('#2852 a commit read alone costs main’s one git command, a short ID one more, and only a pushed one is walked', async () => {
  const sha = 'b'.repeat(40);
  /** @type {string[][]} */ const asked = [];
  const answering = (/** @type {string} */ refs) => async (/** @type {string} */ _cwd, /** @type {string[]} */ args) => {
    asked.push(args);
    // The branches that hold it, nothing from a walk, and the whole ID from rev-parse.
    const stdout = { branch: refs, 'rev-list': '' }[args[0]] ?? `${sha}\n`;
    return { code: 0, stdout, stderr: '' };
  };
  const read = async (/** @type {string} */ refs, /** @type {string} */ id) => {
    asked.length = 0;
    const state = await observeCommit(/** @type {any} */ (answering(refs)), '/work', id);
    return [state.pushed, asked.map((args) => args[0]).join(' ')];
  };
  assert.deepEqual(await read(`${sha} refs/heads/main\n`, sha), [false, 'branch']);
  assert.deepEqual(await read('', sha.slice(0, 9)), [false, 'rev-parse branch']);
  // To one tip, however many hold it: thousands would outgrow a command line.
  assert.deepEqual(await read(`${sha} refs/remotes/origin/main\n${'d'.repeat(40)} refs/remotes/origin/topic\n`, sha), [true, 'branch rev-list']);
  assert.deepEqual(asked[1], ['rev-list', '--max-count=1', sha, '--not', sha, '--']);
});

test('#2852 an unpushed commit whose walk outgrows git’s output reads unpushed, alone and in a batch, as on main', async () => {
  const sha = 'c'.repeat(40);
  // runGit’s answer once rev-list prints past its 16 MiB buffer, as a long history on no remote does.
  const long = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) => {
    if (args[0] === 'branch') return { code: 0, stdout: `${sha} refs/heads/main\n`, stderr: '' };
    if (args.includes('--no-walk')) return { code: 0, stdout: `${sha}\n`, stderr: '' };
    if (args.includes('--branches')) return { code: 0, stdout: '', stderr: '' };
    return { code: 1, stdout: sha, stderr: '' };
  };
  assert.deepEqual(await observeCommit(/** @type {any} */ (long), '/work', sha), { pushed: false, worktree: '/work' });
  assert.deepEqual(Object.fromEntries(await observeCommits(/** @type {any} */ (long), '/work', [sha])), { [sha]: { pushed: false, worktree: '/work' } });
});

test('#2852 a batch whose walks fail costs a git command a commit, and one more a broken one, in any order', async () => {
  const shas = Array.from({ length: 16 }, (_, i) => i.toString(16).repeat(40));
  // A commit whose parent is gone fails every walk that reaches it, and branch --contains names a remote for it.
  const calls = async (/** @type {string[]} */ broken) => {
    let n = 0;
    const git = async (/** @type {string} */ _cwd, /** @type {string[]} */ args) => {
      n++;
      const hit = args.some((a) => broken.includes(a) || broken.some((b) => a === `--contains=${b}`));
      if (args[0] === 'branch') return { code: 0, stdout: `${'d'.repeat(40)} ${hit ? 'refs/remotes/origin/main' : 'refs/heads/topic'}\n`, stderr: '' };
      if (args.includes('--no-walk')) return { code: 0, stdout: `${shas.join('\n')}\n`, stderr: '' };
      return hit ? { code: 128, stdout: '', stderr: 'fatal: Failed to traverse parents' } : { code: 0, stdout: `${args[1]}\n`, stderr: '' };
    };
    const states = await observeCommits(/** @type {any} */ (git), '/work', shas);
    assert.deepEqual(
      broken.map((sha) => states.get(sha)?.pushed),
      broken.map(() => null),
    );
    return n;
  };
  const grouped = await calls(shas.slice(0, 8));
  const interleaved = await calls(shas.filter((_, i) => i % 2));
  assert.deepEqual([grouped, interleaved], [3 + 16 + 8, 3 + 16 + 8]);
});

/** A repository whose second commit only a remote-tracking branch holds. */
const remoteOnly = (/** @type {string} */ prefix) => {
  const work = join(realpathSync(mkdtempSync(join(tmpdir(), prefix))), 'work');
  git(tmpdir(), 'init', '-q', '-b', 'main', work);
  git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'base');
  const sha = git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-m', 'topic');
  git(work, 'update-ref', 'refs/remotes/origin/topic', sha);
  return { work, sha };
};

test('#2852 a pushed commit stays pushed when a file in its checkout is named like its ID', async (t) => {
  const { work, sha } = remoteOnly('obs-named-');
  t.after(() => rmSync(join(work, '..'), { recursive: true, force: true }));
  writeFileSync(join(work, sha), 'an artifact');
  assert.deepEqual(await observeCommit(runGit, work, sha), { pushed: true, worktree: work });
  assert.deepEqual(Object.fromEntries(await observeCommits(runGit, work, [sha])), { [sha]: { pushed: true, worktree: work } });
});

test('#2852 a pushed commit whose remote branch is deleted while it’s read still reads pushed, as on main', async (t) => {
  const { work, sha } = remoteOnly('obs-race-');
  t.after(() => rmSync(join(work, '..'), { recursive: true, force: true }));
  const deleting = async (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {any} */ opts) => {
    const r = await runGit(cwd, args, opts);
    if (args[0] === 'branch') git(work, 'update-ref', '-d', 'refs/remotes/origin/topic');
    return r;
  };
  assert.deepEqual(await observeCommit(/** @type {any} */ (deleting), work, sha), { pushed: true, worktree: work });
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

test('#2852 a local commit on a detached HEAD whose description names refs/remotes/ reads unpushed, as on main', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'obs-detached-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  git(root, 'init', '-q', '--bare', 'bare');
  git(root, 'init', '-q', '-b', 'main', work);
  git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'start');
  // A remote named refs and its branch remotes/foo make git describe the detached HEAD as “detached from refs/remotes/foo”.
  git(work, 'remote', 'add', 'refs', '../bare');
  git(work, 'push', '-q', 'refs', 'HEAD:refs/heads/remotes/foo');
  git(work, 'switch', '-q', '--detach', 'refs/remotes/refs/remotes/foo');
  git(work, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'local');
  const sha = git(work, 'rev-parse', 'HEAD');
  assert.equal((await observeCommit(runGit, work, sha)).pushed, false);
  assert.equal((await observeCommits(runGit, work, [sha])).get(sha)?.pushed, false);
});

test('#2852 a commit git can’t walk is asked alone on the next read, so the rest still read in one batch', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'obs-unwalkable-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const work = join(root, 'work');
  const id = ['-c', 'user.name=t', '-c', 'user.email=t@example.com'];
  git(root, 'init', '-q', '--bare', 'bare');
  git(root, 'init', '-q', '-b', 'main', work);
  git(work, ...id, 'commit', '-q', '--allow-empty', '-m', 'base');
  git(work, 'remote', 'add', 'origin', '../bare');
  git(work, 'push', '-q', 'origin', 'main');
  git(work, 'checkout', '-q', '--detach');
  git(work, ...id, 'commit', '-q', '--allow-empty', '-m', 'parent');
  const parent = git(work, 'rev-parse', 'HEAD');
  git(work, ...id, 'commit', '-q', '--allow-empty', '-m', 'left');
  const left = git(work, 'rev-parse', 'HEAD');
  git(work, 'checkout', '-q', 'main');
  const healthy = [];
  for (let i = 0; i < 10; i++) {
    git(work, ...id, 'commit', '-q', '--allow-empty', '-m', `h${i}`);
    healthy.push(git(work, 'rev-parse', 'HEAD'));
  }
  // The parent goes as a prune takes it, while the left commit’s own object stays.
  rmSync(join(work, '.git', 'objects', parent.slice(0, 2), parent.slice(2)));
  let calls = 0;
  const counted = (/** @type {any[]} */ ...a) => {
    calls++;
    return runGit(...a);
  };
  const read = async () => {
    calls = 0;
    const states = await observeCommits(counted, work, [left, ...healthy]);
    return { calls, left: states.get(left)?.pushed, healthy: healthy.map((sha) => states.get(sha)?.pushed) };
  };
  const first = await read();
  const second = await read();
  assert.equal(first.left, null);
  assert.equal(second.left, null);
  assert.deepEqual(
    second.healthy,
    healthy.map(() => false),
  );
  assert.ok(second.calls <= 5, `${second.calls} git commands on the second read: one batch of three, and the left commit alone`);
});
