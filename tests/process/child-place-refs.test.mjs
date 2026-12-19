// Opening, closing and dropping children’s worktrees in one repository don’t change its refs at the same time (#2513):
// git removes the folder of `postbox/*` reflogs when the last branch in it goes, while another command is about to
// write into it. Git is real, and wrapped to hold each command that makes or deletes a branch until another one begins.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closePlace, dropPlace, openPlace } from '../../server/remote/host/child-place.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** How long a command waits for another to begin, at most: a queue never lets one, so it waits this out each time. */
const HOLD_MS = 250;

/** Whether `args` make or delete a branch. @param {string[]} args */
const changesRefs = (args) => (args.includes('worktree') && args.includes('add') ? true : args[0] === 'branch' && args.length > 2);

/**
 * Git, as Postbox runs it, that holds every command changing a branch until another such command has begun, and
 * records each pair that ran at the same time. @param {string[]} overlaps
 */
function holdingGit(overlaps) {
  /** @type {Set<string>} */
  const running = new Set();
  /** @type {Array<() => void>} */
  let waiting = [];
  return async (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {object} */ o) => {
    if (!changesRefs(args)) return runGit(cwd, args, o);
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
      return await runGit(cwd, args, o);
    } finally {
      running.delete(name);
    }
  };
}

/** A repository with one commit. */
function repository() {
  const top = tempDir('pb-child-refs-');
  run(top, 'init', '-q', '-b', 'main');
  writeFileSync(join(top, 'a.txt'), 'a\n');
  run(top, 'add', '-A');
  run(top, 'commit', '-q', '-m', 'first');
  return top;
}

/**
 * Opens two children’s worktrees, then closes the first, drops the second and opens a third at once, each from the
 * folder given for it, and says which git commands changing branches ran at the same time.
 * @param {string} top the repository’s main worktree @param {[string, string, string]} folders
 */
async function race(top, [one, two, three]) {
  const at = (/** @type {string} */ name) => ({ dir: join(tempDir('pb-child-refs-wt-'), name), branch: `postbox/${name}` });
  const overlaps = /** @type {string[]} */ ([]);
  const git = holdingGit(overlaps);
  const first = /** @type {any} */ (await openPlace({ folder: one, ...at('first-one'), git }));
  const second = /** @type {any} */ (await openPlace({ folder: two, ...at('second-one'), git }));
  const [closed, , opened] = await Promise.all([
    closePlace(first, { message: 'x', git }),
    dropPlace(second, { git }),
    openPlace({ folder: three, ...at('third-one'), git }),
  ]);
  const branches = run(top, 'branch', '--format=%(refname:short)').trim().split('\n').sort();
  return { overlaps, closed, opened, branches };
}

test('opening a child’s worktree while another’s closes or drops never changes the repository’s branches at the same time', async () => {
  const top = repository();
  const { overlaps, closed, opened, branches } = await race(top, [top, top, top]);
  assert.deepEqual(overlaps, [], 'git commands that change branches ran at the same time');
  assert.deepEqual(closed, { branch: null, files: [], more: 0 });
  assert.equal(opened?.branch, 'postbox/third-one');
  assert.equal(branches.join(), 'main,postbox/third-one');
});

test('children of agents in two worktrees of one repository never change its branches at the same time', async () => {
  // Each linked worktree has a top of its own, but its branches and their reflogs are the repository’s, in the common dir.
  const top = repository();
  const linked = join(tempDir('pb-child-refs-linked-'), 'linked');
  run(top, 'worktree', 'add', '-q', '-b', 'side', linked);
  const { overlaps, closed, opened, branches } = await race(top, [top, linked, linked]);
  assert.deepEqual(overlaps, [], 'git commands that change branches ran at the same time');
  assert.deepEqual(closed, { branch: null, files: [], more: 0 });
  assert.equal(opened?.branch, 'postbox/third-one');
  assert.equal(branches.join(), 'main,postbox/third-one,side');
});
