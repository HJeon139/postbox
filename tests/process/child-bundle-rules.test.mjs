// The design’s security rules for a temporary agent’s folder on another computer (#2592;
// designs/architecture/child-sessions.md, “On another computer”), with real git: git’s checks of what comes back, names
// that don’t collide, no write through a link, and a branch made only if none is there. Moved out of
// child-bundle.test.mjs, which has the rest.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { forgetChecks } from '../../server/remote/host/bundle-selftest.mjs';
import {
  bundleBranch,
  bundleSnapshot,
  cacheFor,
  fetchBundle,
  gitFloor,
  KEEP,
  openFromBundle,
  projectKey,
  settingsOf,
  snapshotRef,
  takeBranch,
} from '../../server/remote/host/child-bundle.mjs';
import { closePlace, takeSnapshot } from '../../server/remote/host/child-place.mjs';
import { gitsReason } from '../../server/remote/host/worktree-state.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { computers, git, run, sendChild } from './child-bundle-setup.mjs';

test('#2592 a branch that comes back is checked whatever its parent’s repository says of checks', async () => {
  const c = computers();
  const name = 'th_1-brisk-otter';
  const { snap } = await sendChild(c, name);
  // A commit git’s own checks refuse: an author with no email, as only a hand-made object has.
  const tree = run(c.repo, 'rev-parse', `${snap.base}^{tree}`).trim();
  const bad = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--literally', '--stdin'], {
    cwd: c.repo,
    input: `tree ${tree}\nparent ${snap.base}\nauthor nobody 1 +0000\ncommitter nobody 1 +0000\n\nbad\n`,
    encoding: 'utf8',
  }).trim();
  const other = tempDir('pbbundle-bad-');
  run(other, 'init', '-q', '--bare');
  run(c.repo, 'push', '-q', other, `${bad}:refs/heads/postbox/${name}`);
  const out = join(c.root, 'bad.bundle');
  run(other, 'bundle', 'create', out, `refs/heads/postbox/${name}`, '--not', snap.base);
  run(c.repo, 'cat-file', '-e', bad); // the parent has it already, from making it: take it out so the fetch must bring it
  run(c.repo, 'update-ref', '-d', `refs/heads/postbox/${name}`);
  execFileSync('git', ['-c', 'gc.reflogExpire=now', 'gc', '-q', '--prune=now'], { cwd: c.repo });
  run(c.repo, 'config', 'fetch.fsckObjects', 'false');
  run(c.repo, 'config', 'fetch.fsck.missingEmail', 'ignore');
  await assert.rejects(takeBranch({ repo: c.repo, bundle: out, branch: `postbox/${name}`, name, base: snap.base, git }), /missingEmail|fsck/);
  assert.equal(run(c.repo, 'branch', '--list', `postbox/${name}`), '');
});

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

test('#2592 git’s reason is said when it refuses, not only its exit code', () => {
  const stderr = "From /tmp/x.bundle\n ! [rejected]        refs/x -> refs/x  (non-fast-forward)\nerror: cannot lock ref 'refs/x'\n";
  assert.equal(gitsReason({ code: 1, stderr }), "error: cannot lock ref 'refs/x'");
  assert.equal(
    gitsReason({ code: 1, stderr: 'From /tmp/x.bundle\n ! [rejected]        refs/x -> refs/x  (non-fast-forward)\n' }),
    '! [rejected]        refs/x -> refs/x  (non-fast-forward)',
  );
});

test('#2592 a bundle that comes in is checked with no config of the person’s, the system’s or the repository’s, and runs no hook', async (t) => {
  const c = computers();
  const name = 'th_1-brisk-otter';
  const { snap } = await sendChild(c, name);
  const tree = run(c.repo, 'rev-parse', `${snap.base}^{tree}`).trim();
  const bad = execFileSync('git', ['hash-object', '-t', 'commit', '-w', '--literally', '--stdin'], {
    cwd: c.repo,
    input: `tree ${tree}\nparent ${snap.base}\nauthor nobody 1 +0000\ncommitter nobody 1 +0000\n\nbad\n`,
    encoding: 'utf8',
  }).trim();
  const other = tempDir('pbbundle-bad-');
  run(other, 'init', '-q', '--bare');
  run(c.repo, 'push', '-q', other, `${bad}:refs/heads/postbox/${name}`);
  const out = join(c.root, 'bad.bundle');
  run(other, 'bundle', 'create', out, `refs/heads/postbox/${name}`, '--not', snap.base);
  run(c.repo, 'update-ref', '-d', `refs/heads/postbox/${name}`);
  execFileSync('git', ['-c', 'gc.reflogExpire=now', 'gc', '-q', '--prune=now'], { cwd: c.repo });
  // The person’s own git config relaxes every check, and the repository relaxes it under fsck.* and runs a hook.
  const global = join(c.root, 'gitconfig');
  writeFileSync(global, '[fetch]\n\tfsckObjects = false\n[transfer]\n\tfsckObjects = false\n[fetch "fsck"]\n\tmissingEmail = ignore\n');
  const was = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => (was === undefined ? delete process.env.GIT_CONFIG_GLOBAL : (process.env.GIT_CONFIG_GLOBAL = was)));
  run(c.repo, 'config', 'fsck.missingEmail', 'ignore');
  const ran = join(c.root, 'hook-ran');
  writeFileSync(join(c.repo, '.git', 'hooks', 'reference-transaction'), `#!/bin/sh\ntouch ${ran}\n`, { mode: 0o755 });
  await assert.rejects(takeBranch({ repo: c.repo, bundle: out, branch: `postbox/${name}`, name, base: snap.base, git }), /missingEmail|fsck/);
  assert.equal(existsSync(ran), false, 'no hook ran');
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

test('#2592 a git older than 2.48, which doesn’t check what a bundle brings, takes none, on either end', async () => {
  const c = computers();
  const { snap, out } = await sendChild(c, 'th_1-a');
  /** @type {typeof git} */
  const old = (cwd, args, o) => (args[0] === 'version' ? Promise.resolve({ code: 0, stdout: 'git version 2.34.1\n', stderr: '' }) : git(cwd, args, o));
  await assert.rejects(
    fetchBundle({ repo: c.repo, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/x', git: old }),
    /git 2\.34\.1 .*older than 2\.48/,
  );
  await assert.rejects(gitFloor(old, c.repo), /install git 2\.48 or newer/);
  await gitFloor(git, c.repo); // this computer’s git is new enough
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

test('#2592 a git that takes a known-bad bundle takes no bundle from another computer, and one program does every step', async (t) => {
  const c = computers();
  const { snap, out } = await sendChild(c, 'th_1-a');
  // A git whose fetches skip their checks, as a build of git patched to could.
  /** @type {typeof git} */
  const lax = (cwd, args, o) => {
    const at = args.indexOf('fetch');
    return git(cwd, at < 0 ? args : [...args.slice(0, at), '-c', 'fetch.fsckObjects=false', '-c', 'transfer.fsckObjects=false', ...args.slice(at)], o);
  };
  forgetChecks(); // earlier tests here passed this program
  await assert.rejects(
    fetchBundle({ repo: c.repo, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/x', git: lax }),
    /took a bundle git should refuse/,
  );
  // This computer’s own git passes, and once found it runs by its full path, whatever the PATH says after.
  /** @type {typeof git} */
  const own = (cwd, args, o) => git(cwd, args, o);
  await fetchBundle({ repo: c.repo, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/x', git: own });
  const path = process.env.PATH;
  t.after(() => void (process.env.PATH = path));
  process.env.PATH = '/nonexistent';
  await fetchBundle({ repo: c.repo, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/y', git: own });
});
