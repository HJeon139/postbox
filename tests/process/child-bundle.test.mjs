// A temporary agent’s folder on another computer (#2592; server/remote/host/child-bundle.mjs), with real git and two
// folders standing for the two computers: the snapshot goes with its whole history, later ones send only what’s new, the
// child’s branch comes back and the result’s command applies it, and a bundle that holds anything else is refused.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  bundleBranch,
  bundleSnapshot,
  cacheFor,
  dropBranch,
  haveIn,
  openFromBundle,
  projectKey,
  snapshotRef,
  takeBranch,
} from '../../server/remote/host/child-bundle.mjs';
import { closePlace, takeSnapshot } from '../../server/remote/host/child-place.mjs';
import { computers, git, run, sendChild } from './child-bundle-setup.mjs';

test('#2592 a child on another computer has its parent’s folder, uncommitted work, rules and whole history', async () => {
  const c = computers();
  const { place, snap, made } = await sendChild(c, 'th_1-brisk-otter');
  assert.ok(made?.size, 'a bundle was made');
  assert.equal(readFileSync(join(place.folder, 'a.txt'), 'utf8'), 'not committed\n');
  assert.match(readFileSync(join(place.dir, 'web', '.claude', 'settings.local.json'), 'utf8'), /git push/);
  assert.match(run(place.folder, 'log', '--format=%s'), /commit 1\n$/, 'every commit before the snapshot is there');
  assert.deepEqual(place.repos, snap.repos, 'its parent’s paths, for its task’s');
  assert.equal(run(c.repo, 'rev-parse', snapshotRef('th_1-brisk-otter', snap.base)).trim(), snap.base, 'the parent keeps the snapshot while it works');
});

test('#2592 a later child sends only what the other computer lacks, and nothing when it has it all', async () => {
  const c = computers();
  const first = await sendChild(c, 'th_1-a');
  writeFileSync(join(c.repo, 'web', 'b.txt'), 'new\n');
  const second = await sendChild(c, 'th_1-b');
  assert.ok(second.made);
  const needs = run(c.repo, 'bundle', 'verify', second.out);
  const head = run(c.repo, 'rev-parse', 'main').trim();
  assert.match(needs, new RegExp(`requires this ref:\\s+${head}`), 'it leaves out the history the first sent, which it needs there');
  assert.doesNotMatch(run(c.repo, 'bundle', 'verify', first.out), /requires/, 'the first held the whole history');
  assert.equal(readFileSync(join(second.place.folder, 'b.txt'), 'utf8'), 'new\n');
  assert.deepEqual(new Set(await haveIn(first.cache, git)), new Set([first.snap.base, second.snap.base]));
  // A snapshot the other end has whole, as of a folder that didn’t change in the same second.
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const out = join(c.root, 'none.bundle');
  assert.equal(await bundleSnapshot({ repo: c.repo, name: 'th_1-c', base: second.snap.base, have: [second.snap.base, 'f'.repeat(40)], out, git }), null);
  assert.equal(existsSync(out), false);
  assert.ok(snap);
});

test('#2592 the child’s branch comes back to its parent’s repository, and the result’s command applies it', async () => {
  const c = computers();
  const name = 'th_1-brisk-otter';
  const { place, snap, cache } = await sendChild(c, name);
  writeFileSync(join(place.folder, 'a.txt'), 'the child’s change\n');
  const left = await closePlace(place, { message: 'What @brisk-otter left' });
  assert.deepEqual(left, { branch: `postbox/${name}`, files: ['web/a.txt'], more: 0 });
  const out = join(c.root, 'back.bundle');
  assert.ok(await bundleBranch({ cache, branch: left.branch, base: snap.base, out, git }));
  await takeBranch({ repo: c.repo, bundle: out, branch: `postbox/${name}`, name, base: snap.base, git });
  await dropBranch({ cache, branch: `postbox/${name}`, git });
  assert.throws(() => run(c.repo, 'rev-parse', '--verify', '--quiet', snapshotRef(name, snap.base)), 'the snapshot is let go');
  const patch = execFileSync('git', ['diff-tree', '-p', '--binary', snap.base, `postbox/${name}`], { cwd: c.repo });
  execFileSync('git', ['apply'], { cwd: c.repo, input: patch });
  assert.equal(readFileSync(join(c.folder, 'a.txt'), 'utf8'), 'the child’s change\n');
  assert.equal(await bundleBranch({ cache, branch: null, base: snap.base, out, git }), null, 'one that left no branch sends nothing');
});

test('#2592 a bundle that holds anything but the branch named is refused, as is a branch already there', async () => {
  const c = computers();
  const name = 'th_1-brisk-otter';
  const { snap } = await sendChild(c, name);
  const other = join(c.root, 'main.bundle');
  run(c.repo, 'bundle', 'create', other, 'main');
  await assert.rejects(takeBranch({ repo: c.repo, bundle: other, branch: `postbox/${name}`, name, base: snap.base, git }), /something other than the branch/);
  run(c.repo, 'branch', `postbox/${name}`, 'main');
  await assert.rejects(
    takeBranch({ repo: c.repo, bundle: other, branch: `postbox/${name}`, name, base: snap.base, git }),
    /a branch postbox\/th_1-brisk-otter there already/,
  );
  const cache = await cacheFor(c.there, await projectKey(git, c.repo, snap.base), git);
  await assert.rejects(
    openFromBundle({
      cache,
      bundle: other,
      name: 'th_1-x',
      base: snap.base,
      prefix: '',
      dir: join(c.there, 'x'),
      branch: 'postbox/x',
      settings: [],
      repos: [],
      git,
    }),
    /something other than the branch/,
  );
  await assert.rejects(cacheFor(c.there, '../../etc', git), /isn’t a project’s first commit/);
});

test('#2592 a bundle is hashed as git writes it: the size and SHA-256 it gives are the file’s', async () => {
  const c = computers();
  const { snap } = await sendChild(c, 'th_1-a');
  const out = join(c.root, 'again.bundle');
  const sum = await bundleSnapshot({ repo: snap.repo, name: 'th_1-b', base: snap.base, have: [], out, git });
  const bytes = readFileSync(out);
  assert.deepEqual(sum, { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  assert.equal(statSync(out).mode & 0o777, 0o600);
});
