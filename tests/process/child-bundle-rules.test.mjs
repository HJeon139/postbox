// The design’s security rules for a temporary agent’s folder on another computer (#2592;
// designs/architecture/child-sessions.md, “On another computer”), with real git: git’s checks of what comes back, names
// that don’t collide, no write through a link, and a branch made only if none is there. Moved out of
// child-bundle.test.mjs, which has the rest.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { bundleBranch, bundleSnapshot, cacheFor, KEEP, openFromBundle, projectKey, settingsOf, takeBranch } from '../../server/remote/host/child-bundle.mjs';
import { closePlace, folderThrough, openPlace, takeSnapshot } from '../../server/remote/host/child-place.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { computers, git, run, sendChild } from './child-bundle-setup.mjs';

test('#2592 two children of one name, as in two conversations, keep a snapshot each, on both ends', async () => {
  const c = computers();
  const first = await sendChild(c, 'brisk-otter', 'a');
  writeFileSync(join(c.repo, 'web', 'b.txt'), 'new\n');
  const second = await sendChild(c, 'brisk-otter', 'b');
  assert.notEqual(first.snap.base, second.snap.base);
  for (const repo of [c.repo, first.cache]) {
    const kept = run(repo, 'for-each-ref', '--format=%(objectname)', 'refs/postbox/snapshots/').split('\n').filter(Boolean);
    assert.deepEqual(new Set(kept), new Set([first.snap.base, second.snap.base]), repo);
  }
});

test('#2592 a committed link never takes the saved rules outside the worktree, on either end', async () => {
  const c = computers();
  const outside = tempDir('pbbundle-outside-');
  rmSync(join(c.repo, 'web', '.claude'), { recursive: true });
  symlinkSync(outside, join(c.repo, 'web', '.claude'));
  writeFileSync(join(outside, 'settings.local.json'), '{"permissions":{"allow":["Bash(*)"]}}');
  run(c.repo, 'add', '-A');
  run(c.repo, 'commit', '-q', '-m', 'a link');
  assert.deepEqual(await settingsOf(c.repo, 'web/'), [], 'rules read through a link aren’t the folder’s own');
  rmSync(join(outside, 'settings.local.json'));
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'l.bundle');
  await bundleSnapshot({ repo: snap.repo, name: 'n', base: snap.base, have: [], out, git });
  const settings = [{ at: 'web/', text: '{}' }];
  const o = { cache, bundle: out, name: 'n', base: snap.base, prefix: 'web/', dir: join(c.there, 'n'), branch: 'postbox/n', settings, repos: [], git };
  await openFromBundle(o);
  assert.equal(existsSync(join(outside, 'settings.local.json')), false, 'nothing was written through the link');
});

test('#2592 a reserved branch someone moves while the child’s is fetched is never moved again: the child’s is refused', async () => {
  const c = computers();
  const name = 'th_1-brisk-otter';
  const { place, snap, cache } = await sendChild(c, name);
  writeFileSync(join(place.folder, 'a.txt'), 'the child’s change\n');
  const left = await closePlace(place, { message: 'x' });
  const out = join(c.root, 'back.bundle');
  await bundleBranch({ cache, branch: left.branch, base: snap.base, out, git });
  // Someone moves the reserved branch while the child’s is fetched.
  const main = run(c.repo, 'rev-parse', 'main').trim();
  /** @type {typeof git} */
  const racing = async (cwd, args, o) => {
    if (args.includes('fetch')) run(c.repo, 'branch', '-f', `postbox/${name}`, main);
    return git(cwd, args, o);
  };
  await assert.rejects(takeBranch({ repo: c.repo, bundle: out, branch: `postbox/${name}`, name, base: snap.base, git: racing }), /moved on/);
  assert.equal(run(c.repo, 'rev-parse', `postbox/${name}`).trim(), main, 'theirs is as they made it');
  assert.equal(run(c.repo, 'for-each-ref', 'refs/postbox/incoming/'), '', 'and nothing is left of the fetch');
});

test('#2592 a worktree checked out from a cache protects git’s own folders on any file system', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, name: 'n', base: snap.base, have: [], out, git });
  /** @type {string[][]} */
  const calls = [];
  /** @type {typeof git} */
  const spy = (cwd, args, o) => {
    calls.push(args);
    return git(cwd, args, o);
  };
  await openFromBundle({
    cache,
    bundle: out,
    name: 'n',
    base: snap.base,
    prefix: 'web/',
    dir: join(c.there, 'n'),
    branch: 'postbox/n',
    settings: [],
    repos: [],
    git: spy,
  });
  const add = calls.find((a) => a.includes('worktree') && a.includes('add')) ?? [];
  assert.ok(add.includes('core.protectHFS=true') && add.includes('core.protectNTFS=true'), add.join(' '));
});

test('#2592 a cache forgets only snapshots no child there still works from', async () => {
  const c = computers();
  const first = await sendChild(c, 'th_1-first');
  for (let i = 0; i < KEEP + 2; i++) {
    writeFileSync(join(c.repo, 'web', `n${i}.txt`), `${i}\n`);
    await sendChild(c, `th_1-n${i}`, `n${i}`);
    await closePlace((await sendChild(c, `th_1-m${i}`, `m${i}`)).place, { message: 'x' }); // ended, and left nothing
  }
  const kept = run(first.cache, 'for-each-ref', '--format=%(objectname)', 'refs/postbox/snapshots/');
  assert.match(kept, new RegExp(first.snap.base), 'the first child still works from its snapshot');
});

test('#2592 what the other end names it has reaches git only as a full id, after the end of its options', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  /** @type {string[][]} */
  const calls = [];
  /** @type {typeof git} */
  const spy = (cwd, args, o) => {
    calls.push(args);
    return git(cwd, args, o);
  };
  const head = run(c.repo, 'rev-parse', 'main').trim();
  const out = join(c.root, 'n.bundle');
  await bundleSnapshot({ repo: c.repo, base: snap.base, have: ['--all', 'abc', head, 'f'.repeat(40)], out, git: spy });
  const made = calls.find((a) => a.includes('create')) ?? [];
  assert.deepEqual(made.slice(made.indexOf('--end-of-options') + 1), [`refs/postbox/snapshots/${snap.base}`, `^${head}`]);
  assert.ok(
    calls.every((a) => !a.includes('--all') && !a.includes('abc')),
    'nothing but a full id reaches git',
  );
});

test('#2592 a snapshot is checked out only with room for it unpacked, and the 1 GiB kept', async () => {
  const c = computers();
  writeFileSync(join(c.repo, 'web', 'big.txt'), 'x'.repeat(3_000_000));
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: [], out, git });
  // The bundle is small, as one that compresses well is; unpacked, it needs more room than there is.
  const statfs = async () => ({ bsize: 1, bavail: 1024 ** 3 + 1_000_000 });
  const o = {
    cache,
    bundle: out,
    name: 'n',
    base: snap.base,
    prefix: 'web/',
    dir: join(c.there, 'n'),
    branch: 'postbox/n',
    settings: [],
    repos: [],
    git,
    statfs,
  };
  await assert.rejects(openFromBundle(o), /room/);
  assert.equal(existsSync(join(c.there, 'n')), false, 'nothing was checked out');
});

test('#2592 a cache and a worktree are made below a root resolved once, through no link', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const key = await projectKey(git, snap.repo, snap.base);
  const outside = tempDir('pbbundle-outside-');
  mkdirSync(c.there, { recursive: true });
  symlinkSync(outside, join(c.there, '.cache'));
  await assert.rejects(cacheFor(c.there, key, git), /a link/);
  assert.deepEqual(readdirSync(outside), [], 'nothing was made through it');
  rmSync(join(c.there, '.cache'));
  const cache = await cacheFor(c.there, key, git);
  assert.equal(cache, join(realpathSync(c.there), '.cache', `${key}.git`), 'the root as it really is');
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: [], out, git });
  symlinkSync(outside, join(c.there, 'n'));
  const o = { cache, bundle: out, name: 'n', base: snap.base, prefix: 'web/', dir: join(c.there, 'n'), branch: 'postbox/n', settings: [], repos: [], git };
  await assert.rejects(openFromBundle(o), /a link/);
  assert.deepEqual(readdirSync(outside), []);
  // The worktree is made, and named, at the root as resolved, not through a link above it that could change after.
  const through = join(c.root, 'through');
  symlinkSync(c.there, through);
  const place = await openFromBundle({ ...o, dir: join(through, 'm'), branch: 'postbox/m' });
  assert.equal(place.dir, join(realpathSync(c.there), 'm'));
  assert.ok(place.folder.startsWith(place.dir));
});

test('#2592 the folder a child works in is reached through no link in what came, whatever folder the other end names', async () => {
  const c = computers();
  const outside = tempDir('pbbundle-outside-');
  symlinkSync(outside, join(c.repo, 'linked'));
  run(c.repo, 'add', 'linked');
  run(c.repo, 'commit', '-q', '-m', 'a link to a folder outside');
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: [], out, git });
  const o = { cache, bundle: out, name: 'n', base: snap.base, dir: join(c.there, 'n'), branch: 'postbox/n', settings: [], repos: [], git };
  await assert.rejects(openFromBundle({ ...o, prefix: 'linked/' }), /a link or a file/);
  assert.deepEqual(readdirSync(outside), [], 'nothing was made through it');
});

test('#2592 a checkout that fails after its worktree is made leaves no folder, worktree or branch behind', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: [], out, git });
  /** @type {typeof git} */
  const failing = (cwd, args, o) =>
    args.includes('checkout') ? Promise.resolve({ code: 1, stdout: '', stderr: 'fatal: the disk is full' }) : git(cwd, args, o);
  const o = { cache, bundle: out, name: 'n', base: snap.base, prefix: 'web/', dir: join(c.there, 'n'), branch: 'postbox/n', settings: [], repos: [] };
  await assert.rejects(openFromBundle({ ...o, noSetups: true, git: failing }), /the disk is full/);
  assert.equal(existsSync(join(c.there, 'n')), false, 'no folder');
  assert.doesNotMatch(run(cache, 'worktree', 'list', '--porcelain'), /\/n\n/, 'no worktree');
  assert.equal(run(cache, 'branch', '--list', 'postbox/n'), '', 'no branch');
});

test('#2592 what the other end says it has counts only as full ids: a ref’s name leaves nothing out of the bundle', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: ['HEAD', 'main', 'refs/heads/main'], out, git });
  // A bundle with nothing left out needs nothing in the repository it goes into.
  const empty = join(c.root, 'empty');
  mkdirSync(empty);
  run(empty, 'init', '-q');
  run(empty, 'bundle', 'verify', out);
});

test('#2592 a start refused for a branch already there leaves that branch, as one kept from an earlier child', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: [], out, git });
  const o = { cache, bundle: out, name: 'n', base: snap.base, prefix: 'web/', settings: [], repos: [], git };
  // An earlier child of the same name left its branch here, with work on it.
  const first = await openFromBundle({ ...o, dir: join(c.there, 'n'), branch: 'postbox/n' });
  writeFileSync(join(first.folder, 'work.txt'), 'its work\n');
  await closePlace(first, { message: 'kept', git });
  const kept = run(cache, 'rev-parse', 'refs/heads/postbox/n').trim();
  await assert.rejects(openFromBundle({ ...o, dir: join(c.there, 'n2'), branch: 'postbox/n' }));
  assert.equal(run(cache, 'rev-parse', 'refs/heads/postbox/n').trim(), kept, 'the kept branch is still there');
});

test('#2592 a child’s folder never climbs out of its worktree, and one on this computer’s own path is reached through no link', async () => {
  const c = computers();
  const dir = join(c.root, 'wt');
  mkdirSync(join(dir, 'x'), { recursive: true });
  await assert.rejects(folderThrough(dir, '../wt/x/'), /isn’t a folder in the worktree/);
  await assert.rejects(folderThrough(dir, 'x/../../'), /isn’t a folder in the worktree/);
  // A checkout that holds a link where the child’s folder goes, as a tree can.
  const outside = tempDir('pbbundle-outside-');
  const here = join(c.root, 'here', 'n');
  /** @type {typeof git} */
  const linking = async (cwd, args, o) => {
    const r = await git(cwd, args, o);
    if (args.includes('worktree') && args.includes('add') && r.code === 0) {
      rmSync(join(here, 'web'), { recursive: true, force: true });
      symlinkSync(outside, join(here, 'web'));
    }
    return r;
  };
  await assert.rejects(openPlace({ folder: c.folder, dir: here, branch: 'postbox/n', git: linking }), /a link or a file/);
  assert.deepEqual(readdirSync(outside), []);
  assert.equal(existsSync(here), false, 'its worktree is taken away');
});

test('#2592 a start that fails after git made its branch takes that branch away, from a cache too', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: [], out, git });
  /** @type {typeof git} Git that makes the worktree and its branch, then says the checkout failed. */
  const failing = async (cwd, args, o) => {
    const r = await git(cwd, args, o);
    return args.includes('worktree') && args.includes('add') ? { code: 1, stdout: '', stderr: 'fatal: the disk is full' } : r;
  };
  const o = { cache, bundle: out, name: 'n', base: snap.base, prefix: 'web/', dir: join(c.there, 'n'), branch: 'postbox/n', settings: [], repos: [] };
  await assert.rejects(openFromBundle({ ...o, git: failing }), /the disk is full/);
  assert.equal(run(cache, 'branch', '--list', 'postbox/n'), '', 'no branch');
  assert.equal(existsSync(join(c.there, 'n')), false, 'no folder');
});
