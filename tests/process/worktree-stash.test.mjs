// #1607: git keeps one stash stack for every worktree of a repository, so one lane’s `git stash pop` can take
// another lane’s entry. The guide tells agents to set work aside another way; these tests show the hazard, and that the
// way the guide names can’t take another lane’s changes.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { guideText, turnFacts } from '../../server/adapters/guide.mjs';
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

test('#1607 a WIP commit can’t take another lane’s changes, and keeps a new file too', async () => {
  const { a, b } = await twoLanes('stash-safe');
  writeFileSync(join(a, 'new.txt'), 'new\n'); // one `git stash create` would leave out, and say nothing
  git(a, ['add', '-A']);
  git(a, ['commit', '-q', '-m', 'wip']);
  git(b, ['commit', '-q', '-m', 'wip']);
  assert.equal(git(b, ['stash', 'list']).trim(), '', 'nothing on the shared stack');
  git(a, ['reset', '-q', '--soft', 'HEAD~1']);
  assert.equal(git(a, ['ls-files']).includes('a.txt') && git(a, ['ls-files']).includes('new.txt'), true);
  assert.equal(git(a, ['ls-files', 'b.txt']).trim(), '', 'A has none of B’s');
});

test('#1607 an agent with a shell, company and a project in a repository is told worktrees share one stash; others aren’t', async () => {
  const { project: p } = await project('stash-told');
  const room = [{ handle: 'b', role: 'builds' }];
  const facts = (/** @type {any} */ persona, /** @type {any} */ r, /** @type {any} */ proj = p) =>
    turnFacts({ persona, handles: ['a', 'b'], room: r, project: proj });
  const shell = { handle: 'a', tools: ['shell'] };
  const told = facts(shell, room);
  assert.match(told, /Git worktrees share one `git stash`/);
  assert.match(told, /WIP commit/);
  assert.match(facts(shell, room, { ...p, folder: join(p.folder, 'sub') }), /git stash/, 'a folder below the repository’s top');
  assert.doesNotMatch(facts(shell, []), /git stash/, 'alone in the room');
  assert.doesNotMatch(facts({ handle: 'a', tools: [] }, room), /git stash/, 'no shell');
  assert.doesNotMatch(facts(shell, room, { id: 'x', folder: '/postbox-no-such-folder/project' }), /git stash/, 'no repository');
  assert.doesNotMatch(facts(shell, room, null), /git stash/, 'no project');
  assert.doesNotMatch(guideText(), /git stash/, 'not in the guide every agent reads');
});
