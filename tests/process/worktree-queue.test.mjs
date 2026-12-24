// Sibling worktree callers in one repository share repo-queue.mjs (#2500): agent-worktree.mjs, worktree-sweep.mjs and
// agent-submodules.mjs never add or remove worktrees in the same repository while another caller does, including child
// sessions (child-place.mjs). Git is real and wrapped to hold each worktree add/remove or branch change until another begins.

import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { addSubmodules } from '../../server/adapters/agent-submodules.mjs';
import { agentPlace } from '../../server/adapters/agent-worktree.mjs';
import { deletedWorktrees, sweepWorktrees } from '../../server/adapters/worktree-sweep.mjs';
import { closePlace, openPlace } from '../../server/remote/host/child-place.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { Store } from '../../server/store.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

const HOLD_MS = 250;

/** Whether `args` add or remove a worktree, or make or delete a branch. @param {string[]} args */
const mutatesRepo = (args) => (args.includes('worktree') && (args.includes('add') || args.includes('remove'))) || (args[0] === 'branch' && args.length > 2);

/**
 * Shared overlap detector across both `git(cwd, args, o)` and `exec(file, args, o, cb)` callers.
 * @param {string[]} overlaps
 */
function tracker(overlaps) {
  /** @type {Set<string>} */
  const running = new Set();
  /** @type {Array<() => void>} */
  let waiting = [];
  const hold = async (/** @type {string[]} */ args, /** @type {() => Promise<any>} */ fn) => {
    if (!mutatesRepo(args)) return fn();
    const name = args
      .filter((a) => !a.startsWith('-') && a !== 'submodule.recurse=false')
      .slice(0, 2)
      .join(' ');
    for (const other of running) overlaps.push(`${name} began while ${other} ran`);
    running.add(name);
    for (const wake of waiting) wake();
    waiting = [];
    await new Promise((done) => {
      waiting.push(done);
      setTimeout(done, HOLD_MS);
    });
    try {
      return await fn();
    } finally {
      running.delete(name);
    }
  };
  const git = (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {object} */ o) => hold(args, () => runGit(cwd, args, o));
  const exec = /** @type {typeof execFile} */ (
    /** @type {unknown} */ (
      (/** @type {string} */ file, /** @type {string[]} */ args, /** @type {any} */ o, /** @type {any} */ cb) => {
        void hold(args, () => new Promise((done) => execFile(file, args, o, (...res) => done(res)))).then((res) => cb(...res));
      }
    )
  );
  return { git, exec };
}

/** A repository with one commit. */
function repository() {
  const top = tempDir('pb-wt-queue-');
  run(top, 'init', '-q', '-b', 'main');
  writeFileSync(join(top, 'a.txt'), 'a\n');
  run(top, 'add', '-A');
  run(top, 'commit', '-q', '-m', 'first');
  return top;
}

test('agent-worktree.mjs and child-place.mjs never add or remove worktrees in one repository at the same time', async () => {
  const top = repository();
  const workRoot = join(tempDir('pb-wt-queue-data-'), 'workspaces');
  const project = { id: 'pr_1', folder: top };
  const overlaps = /** @type {string[]} */ ([]);
  const { git } = tracker(overlaps);
  const child = /** @type {any} */ (await openPlace({ folder: top, dir: join(tempDir('pb-wt-queue-ch-'), 'c1'), branch: 'postbox/c1', git }));
  const [closed, a, b] = await Promise.all([
    closePlace(child, { message: 'x', git }),
    agentPlace({ id: 'pe_A', handle: 'a' }, project, workRoot, { git, log: () => {} }),
    agentPlace({ id: 'pe_B', handle: 'b' }, project, workRoot, { git, log: () => {} }),
  ]);
  assert.deepEqual(overlaps, [], 'agent worktree add overlapped with child close or sibling agent add');
  assert.deepEqual(closed, { branch: null, files: [], more: 0 });
  assert.equal(a.why, undefined);
  assert.equal(b.why, undefined);
  assert.notEqual(a.folder, top);
  assert.notEqual(b.folder, top);
});

test('worktree-sweep.mjs never removes a worktree while child-place.mjs adds one in the same repository', async () => {
  const top = repository();
  const workRoot = join(tempDir('pb-wt-queue-sweep-'), 'workspaces');
  const project = { id: 'pr_1', folder: top };
  await agentPlace({ id: 'pe_Gone', handle: 'gone' }, project, workRoot, { log: () => {} });
  const store = new Store(null);
  const gone = await deletedWorktrees(store, workRoot);
  assert.equal(gone.length, 1);
  const overlaps = /** @type {string[]} */ ([]);
  const { git, exec } = tracker(overlaps);
  const [, opened] = await Promise.all([
    sweepWorktrees(store, workRoot, gone, { signal: new AbortController().signal, log: () => {}, exec }),
    openPlace({ folder: top, dir: join(tempDir('pb-wt-queue-open-'), 'c2'), branch: 'postbox/c2', git }),
  ]);
  assert.deepEqual(overlaps, [], 'worktree sweep remove overlapped with child worktree add');
  assert.equal(opened?.branch, 'postbox/c2');
});

test('agent-submodules.mjs never adds two worktrees to the same submodule repository at the same time', async () => {
  const sub = repository();
  const top = repository();
  run(top, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', sub, 'libs/sub');
  run(top, 'commit', '-q', '-m', 'add sub');
  const wt1 = join(tempDir('pb-wt-queue-sub-'), 'wt1');
  const wt2 = join(tempDir('pb-wt-queue-sub-'), 'wt2');
  mkdirSync(join(wt1, 'libs'), { recursive: true });
  mkdirSync(join(wt2, 'libs'), { recursive: true });
  const overlaps = /** @type {string[]} */ ([]);
  const { git } = tracker(overlaps);
  const [left1, left2] = await Promise.all([
    addSubmodules(git, { repo: top, dir: wt1, branch: 'postbox/sub-1' }),
    addSubmodules(git, { repo: top, dir: wt2, branch: 'postbox/sub-2' }),
  ]);
  assert.deepEqual(overlaps, [], 'concurrent submodule worktree adds overlapped');
  assert.deepEqual(left1, []);
  assert.deepEqual(left2, []);
});
