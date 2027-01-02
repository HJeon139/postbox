// How a temporary agent’s task names paths to its starter’s folder (#2594, server/child-worktree.mjs; designs/architecture/
// child-sessions.md, “An ignored input”): each path is read whole, once, as written, and decided whole: kept its
// starter’s, or moved into the copy.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPlace, pathsIn } from '../server/child-worktree.mjs';

test('a kept path that names the folder again inside it stays whole, and a rewritten one moves only its start', () => {
  const place = { repos: ['/app'], dir: '/copy' };
  const task = 'Read /app/scratch/app/draft.md and fix /app/src/app/a.txt.';
  assert.deepEqual(pathsIn(task, place), ['/app/scratch/app/draft.md', '/app/src/app/a.txt']);
  assert.equal(inPlace(task, place, ['/app/scratch/app/draft.md']), 'Read /app/scratch/app/draft.md and fix /copy/src/app/a.txt.');
});

test('a folder whose path has a space in it is still found, and a path in it is read up to the next space', () => {
  const place = { repos: ['/srv/my app'], dir: '/copy' };
  const task = 'Read /srv/my app/scratch/draft.md and fix /srv/my app/a.txt.';
  assert.deepEqual(pathsIn(task, place), ['/srv/my app/scratch/draft.md', '/srv/my app/a.txt']);
  assert.equal(inPlace(task, place, ['/srv/my app/scratch/draft.md']), 'Read /srv/my app/scratch/draft.md and fix /copy/a.txt.');
});
