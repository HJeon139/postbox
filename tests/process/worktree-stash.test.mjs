// #1607: git keeps one stash stack for every worktree of a repository, so one lane’s `git stash pop` can take
// another lane’s entry. The guide tells agents to set work aside another way; these tests show the hazard, and that the
// ways the guide names can’t take another lane’s changes.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { guideText } from '../../server/adapters/guide.mjs';
import { git, project } from './agent-worktree-fixture.mjs';

/** Two lanes, each in its own worktree of one repository, each with a change of its own. @param {string} name */
async function twoLanes(name) {
  const { project: p } = await project(name);
  const a = join(p.folder, '..', 'lane-a');
  const b = join(p.folder, '..', 'lane-b');
  git(p.folder, ['worktree', 'add', '-q', '-b', 'lane-a', a]);
  git(p.folder, ['worktree', 'add', '-q', '-b', 'lane-b', b]);
  writeFileSync(join(a, 'a.txt'), 'a\n');
  git(a, ['add', 'a.txt']);
  writeFileSync(join(b, 'b.txt'), 'b\n');
  git(b, ['add', 'b.txt']);
  return { a, b };
}

test('#1607 the hazard: lane A’s stash pop takes lane B’s entry when both set work aside', async () => {
  const { a, b } = await twoLanes('stash-hazard');
  git(a, ['stash', '-q']);
  git(b, ['stash', '-q']); // B’s entry is now stash@{0}
  git(a, ['stash', 'pop', '-q']); // A means its own
  assert.equal(git(a, ['ls-files', 'b.txt']).trim(), 'b.txt', 'A got B’s file');
  assert.equal(git(a, ['ls-files', 'a.txt']).trim(), '', 'and A’s own is still in the shared stack');
});

test('#1607 a WIP commit, or a stash made by `stash create` and applied by its SHA, can’t take another lane’s changes', async () => {
  const { a, b } = await twoLanes('stash-safe');
  git(a, ['commit', '-q', '-m', 'wip']);
  const sha = git(b, ['stash', 'create']).trim();
  git(b, ['reset', '-q', '--hard']);
  assert.equal(git(b, ['stash', 'list']).trim(), '', 'nothing on the shared stack');
  git(a, ['reset', '-q', '--soft', 'HEAD~1']);
  assert.equal(git(a, ['ls-files', 'a.txt']).trim(), 'a.txt');
  assert.equal(git(a, ['ls-files', 'b.txt']).trim(), '', 'A has none of B’s');
  git(b, ['stash', 'apply', '-q', sha]);
  assert.equal(git(b, ['ls-files', 'b.txt']).trim(), 'b.txt', 'B gets its own back');
  assert.equal(git(b, ['ls-files', 'a.txt']).trim(), '');
});

test('#1607 the guide tells agents that worktrees share one stash, and to use a WIP commit or stash create instead', () => {
  const g = guideText();
  assert.match(g, /Worktrees share one `git stash`/);
  assert.match(g, /WIP commit/);
  assert.match(g, /git stash create/);
});
