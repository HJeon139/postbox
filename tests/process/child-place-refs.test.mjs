// Opening, closing and dropping children’s worktrees in one repository don’t change its worktrees or refs at the same
// time (#2513, #2500): git removes the folder of `postbox/*` reflogs when the last branch in it goes, and removes
// `.git/worktrees/` when the last linked worktree goes, while another command is about to write into either. Git is
// real, and wrapped to hold each command that adds or removes a worktree or changes a branch until another one begins.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { closePlace, dropPlace, openPlace } from '../../server/remote/host/child-place.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { repository, run, tracker } from './worktree-race.mjs';

const at = (/** @type {string} */ name) => ({ dir: join(tempDir('pb-child-refs-wt-'), name), branch: `postbox/${name}` });

/**
 * Opens two children’s worktrees, then closes the first, drops the second and opens a third at once, each from the
 * folder given for it, and says which git commands changing worktrees or branches ran at the same time.
 * @param {string} top the repository’s main worktree @param {[string, string, string]} folders
 */
async function race(top, [one, two, three]) {
  const overlaps = /** @type {string[]} */ ([]);
  const { git } = tracker(overlaps);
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

test('opening a child’s worktree while another’s closes or drops never changes worktrees or branches at the same time', async () => {
  const top = repository('pb-child-refs-');
  const { overlaps, closed, opened, branches } = await race(top, [top, top, top]);
  assert.deepEqual(overlaps, [], 'git commands that change worktrees or branches ran at the same time');
  assert.deepEqual(closed, { branch: null, files: [], more: 0 });
  assert.equal(opened?.branch, 'postbox/third-one');
  assert.equal(branches.join(), 'main,postbox/third-one');
});

test('closing a child’s worktree never removes it while another opens in the same repository', async () => {
  const top = repository('pb-child-refs-');
  const overlaps = /** @type {string[]} */ ([]);
  const { git } = tracker(overlaps);
  const first = /** @type {any} */ (await openPlace({ folder: top, ...at('close-first'), git }));
  const [, opened] = await Promise.all([closePlace(first, { message: 'x', git }), openPlace({ folder: top, ...at('close-next'), git })]);
  assert.deepEqual(overlaps, [], 'close: worktree remove overlapped with worktree add');
  assert.equal(opened?.branch, 'postbox/close-next');
});

test('dropping a child’s worktree never removes it while another opens in the same repository', async () => {
  const top = repository('pb-child-refs-');
  const overlaps = /** @type {string[]} */ ([]);
  const { git } = tracker(overlaps);
  const first = /** @type {any} */ (await openPlace({ folder: top, ...at('drop-first'), git }));
  const [, opened] = await Promise.all([dropPlace(first, { git }), openPlace({ folder: top, ...at('drop-next'), git })]);
  assert.deepEqual(overlaps, [], 'drop: worktree remove overlapped with worktree add');
  assert.equal(opened?.branch, 'postbox/drop-next');
});

test('children of agents in two worktrees of one repository never change its worktrees or branches at the same time', async () => {
  // Each linked worktree has a top of its own, but its worktrees, branches and reflogs are the repository’s, in the common dir.
  const top = repository('pb-child-refs-');
  const linked = join(tempDir('pb-child-refs-linked-'), 'linked');
  run(top, 'worktree', 'add', '-q', '-b', 'side', linked);
  const { overlaps, closed, opened, branches } = await race(top, [top, linked, linked]);
  assert.deepEqual(overlaps, [], 'git commands that change worktrees or branches ran at the same time');
  assert.deepEqual(closed, { branch: null, files: [], more: 0 });
  assert.equal(opened?.branch, 'postbox/third-one');
  assert.equal(branches.join(), 'main,postbox/third-one,side');
});
