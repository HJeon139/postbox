// How a temporary agent’s task names paths to its starter’s folder (#2594, server/child-worktree.mjs; designs/architecture/
// child-sessions.md, “An ignored input”): each path is read whole, once, as written, and decided whole: kept its
// starter’s, or moved into the copy.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inPlace, pathsIn } from '../server/child-worktree.mjs';
import { SENDING } from '../shared/limits.mjs';
import { message } from '../shared/remote-protocol.mjs';
import { NAMED_FILES } from '../shared/remote-protocol-place.mjs';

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

test('a path ends the same after a run of closing marks, however they mix', () => {
  const place = { repos: ['/app'], dir: '/copy' };
  const task = 'See /app/a.md. /app/x... /app/c.md?! /app/y!?. /app/z.! /app/s/.. /app/s/. here.';
  assert.deepEqual(pathsIn(task, place), ['/app/a.md', '/app/x', '/app/c.md', '/app/y', '/app/z']);
});

test('a name made only of marks stays whole, as a “.” or “..” does', () => {
  const place = { repos: ['/app'], dir: '/copy' };
  assert.deepEqual(pathsIn('See /app/s/!! and /app/s/?', place), ['/app/s/!!', '/app/s/?']);
});

test('a task as long as `start_agent` takes, with long runs of marks, is read in a moment', () => {
  const place = { repos: ['/app'], dir: '/copy' };
  /** How long `read` takes, in ms. @param {() => unknown} read */
  const took = (read) => {
    const start = performance.now();
    read();
    return performance.now() - start;
  };
  for (const marks of ['!', '?', '.', '/', '!?', '?.!', '/.', '!/']) {
    const task = `/app/a${marks.repeat(Math.floor((SENDING.message - 7) / marks.length))}x`;
    assert.ok(took(() => pathsIn(task, place)) < 200, `pathsIn took too long on a run of “${marks}”`);
    assert.ok(took(() => inPlace(task, place, ['/app/a'])) < 200, `inPlace took too long on a run of “${marks}”`);
  }
});

test('two paths joined by a mark that can’t end a name, with no space, are each read whole and each decided', () => {
  const place = { repos: ['/srv/app'], dir: '/copy' };
  for (const mark of ['、', '和', '—', '=', '&', '#', '+']) {
    const task = `Fix /srv/app/app/a.txt${mark}/srv/app/app/b.txt now.`;
    assert.deepEqual(pathsIn(task, place), ['/srv/app/app/a.txt', '/srv/app/app/b.txt'], `joined by “${mark}”`);
    assert.equal(inPlace(task, place), `Fix /copy/app/a.txt${mark}/copy/app/b.txt now.`, `joined by “${mark}”`);
  }
  assert.equal(inPlace('Run s#/srv/app/app/a#/srv/app/app/b# there.', place), 'Run s#/copy/app/a#/copy/app/b# there.');
  const kept = 'Read /srv/app/scratch/d.md、/srv/app/app/b.txt和/srv/app/scratch/e.md.';
  assert.equal(inPlace(kept, place, ['/srv/app/scratch/d.md', '/srv/app/scratch/e.md']), 'Read /srv/app/scratch/d.md、/copy/app/b.txt和/srv/app/scratch/e.md.');
});

test('the folder named again after a letter or a slash inside a path is still part of that path', () => {
  const place = { repos: ['/srv/app'], dir: '/copy' };
  assert.deepEqual(pathsIn('See /srv/app/x/srv/app/y and /srv/app/x//srv/app/y.', place), ['/srv/app/x/srv/app/y']);
});

test('a bold or underlined path, or one with a line anchor, is decided without its closing marks, which stay in the text', () => {
  const place = { repos: ['/srv/app'], dir: '/copy' };
  const task =
    'Read **/srv/app/scratch/draft.md**, _/srv/app/scratch/notes.md_, __/srv/app/scratch/n.md__. and /srv/app/scratch/draft.md#L10, /srv/app/scratch/n.md#L3-L9. Fix **/srv/app/a.txt**.';
  assert.deepEqual(pathsIn(task, place), ['/srv/app/scratch/draft.md', '/srv/app/scratch/notes.md', '/srv/app/scratch/n.md', '/srv/app/a.txt']);
  const kept = ['/srv/app/scratch/draft.md', '/srv/app/scratch/notes.md', '/srv/app/scratch/n.md'];
  assert.equal(inPlace(task, place, kept), task.replace('**/srv/app/a.txt**', '**/copy/a.txt**'));
});

test('a name that ends in “_” or “*” keeps it when no mark opened its path', () => {
  const place = { repos: ['/srv/app'], dir: '/copy' };
  assert.deepEqual(pathsIn('Read /srv/app/src/__pycache__ and /srv/app/notes_ and /srv/app/x*.', place), [
    '/srv/app/src/__pycache__',
    '/srv/app/notes_',
    '/srv/app/x*',
  ]);
});

test('a task naming more paths than a host is asked about gives the first 50, as many as the ask takes', () => {
  const place = { repos: ['/srv/app'], dir: '/copy' };
  const named = Array.from({ length: NAMED_FILES + 1 }, (_, i) => `/srv/app/scratch/${i}.md`);
  const paths = pathsIn(`Read ${named.join(' and ')}.`, place);
  assert.equal(NAMED_FILES, 50);
  assert.deepEqual(paths, named.slice(0, NAMED_FILES));
  const full = { folder: '/copy', dir: '/copy', repo: '/srv/app', branch: 'postbox/brisk-otter', base: 'a'.repeat(40), repos: ['/srv/app'] };
  assert.doesNotThrow(() => message('postbox-to-daemon', 'place', { id: 'p1', do: 'ignored', place: full, paths }));
  assert.throws(() => message('postbox-to-daemon', 'place', { id: 'p1', do: 'ignored', place: full, paths: named }), 'a host refuses one more');
});

test('a task as long as `start_agent` takes, full of paths joined by marks, is read in a moment', () => {
  const place = { repos: ['/srv/app', '/srv/app-link'], dir: '/copy' };
  /** How long `read` takes, in ms. @param {() => unknown} read */
  const took = (read) => {
    const start = performance.now();
    read();
    return performance.now() - start;
  };
  for (const unit of ['、/srv/ap', '、', '=/srv/app/a', '**', '#L1', '_/srv/app/_']) {
    const task = `/srv/app/a${unit.repeat(Math.floor(SENDING.message / unit.length))}`;
    assert.ok(took(() => pathsIn(task, place)) < 200, `pathsIn took too long on a run of “${unit}”`);
    assert.ok(took(() => inPlace(task, place, ['/srv/app/a'])) < 200, `inPlace took too long on a run of “${unit}”`);
  }
});
