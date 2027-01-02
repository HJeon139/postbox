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

test('a path that ends in “..”, “.” or “//” is judged as written, so git isn’t asked about it and it becomes the copy’s', () => {
  const place = { repos: ['/app'], dir: '/copy' };
  const task = 'See /app/scratch/.. and /app/scratch/. and /app/scratch// here.';
  assert.deepEqual(pathsIn(task, place), []);
  assert.equal(inPlace(task, place, ['/app/scratch']), 'See /copy/scratch/.. and /copy/scratch/. and /copy/scratch// here.');
});

test('a sentence’s closing marks and a folder’s one slash still aren’t part of the path', () => {
  const place = { repos: ['/app'], dir: '/copy' };
  assert.deepEqual(pathsIn('Read /app/a.md. Then /app/b.md! Or /app/c.md?! Look in /app/scratch/ and /app/x...', place), [
    '/app/a.md',
    '/app/b.md',
    '/app/c.md',
    '/app/scratch',
    '/app/x',
  ]);
});

test('a copy with no folder to find leaves its task as it was', () => {
  const place = { repos: [], dir: '/copy' };
  assert.deepEqual(pathsIn('Fix /app/a.txt, then tell me.', place), []);
  assert.equal(inPlace('Fix /app/a.txt, then tell me.', place), 'Fix /app/a.txt, then tell me.');
});
