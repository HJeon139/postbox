// Git’s checks of a bundle that comes from another computer (#2592; designs/architecture/child-sessions.md, “On another
// computer”, the third security rule), with real git: checks no config weakens, a git that makes them, and git’s reason
// when it refuses. Moved out of child-bundle-rules.test.mjs.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { forgetChecks } from '../../server/remote/host/bundle-selftest.mjs';
import {
  bundleSnapshot,
  cacheFor,
  fetchBundle,
  gitFloor,
  openFromBundle,
  projectKey,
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

test('#2592 a worktree from a cache is checked out and closed with no config of the person’s or the system’s', async () => {
  const c = computers();
  const snap = /** @type {any} */ (await takeSnapshot(c.folder, git));
  const cache = await cacheFor(c.there, await projectKey(git, snap.repo, snap.base), git);
  const out = join(c.root, 'p.bundle');
  await bundleSnapshot({ repo: snap.repo, base: snap.base, have: [], out, git });
  /** @type {{ args: string[], foreign: boolean }[]} */
  const calls = [];
  /** @type {typeof git} */
  const spy = (cwd, args, o) => {
    calls.push({ args, foreign: Boolean(o?.foreign) });
    return git(cwd, args, o);
  };
  const place = await openFromBundle({
    cache,
    bundle: out,
    name: 'n',
    base: snap.base,
    prefix: 'web/',
    dir: join(c.there, 'n'),
    branch: 'postbox/n',
    settings: [],
    repos: [],
    noSetups: true,
    git: spy,
  });
  writeFileSync(join(place.folder, 'a.txt'), 'x\n');
  await closePlace(place, { message: 'x', git: spy });
  const inTree = calls.filter(({ args }) => ['worktree', 'sparse-checkout', 'checkout', 'add', 'commit'].some((w) => args.includes(w)));
  assert.ok(inTree.length >= 5, String(inTree.length));
  for (const { args, foreign } of inTree) assert.ok(foreign, args.join(' '));
});

test('#2592 the check of this computer’s git passes only when git refuses its bundle for its checks, whatever config says', async (t) => {
  const c = computers();
  const { snap, out } = await sendChild(c, 'th_1-a');
  /** @type {typeof git} */
  const lax = (cwd, args, o) => {
    const at = args.indexOf('fetch');
    return git(cwd, at < 0 ? args : [...args.slice(0, at), '-c', 'fetch.fsckObjects=false', '-c', 'transfer.fsckObjects=false', ...args.slice(at)], o);
  };
  // A person’s config that makes new repositories another kind fails the check’s own setup, which isn’t a refusal.
  const global = join(c.root, 'gitconfig');
  writeFileSync(global, '[init]\n\tdefaultObjectFormat = sha256\n');
  const was = process.env.GIT_CONFIG_GLOBAL;
  process.env.GIT_CONFIG_GLOBAL = global;
  t.after(() => (was === undefined ? delete process.env.GIT_CONFIG_GLOBAL : (process.env.GIT_CONFIG_GLOBAL = was)));
  forgetChecks();
  const fetch = { repo: c.repo, bundle: out, ref: snapshotRef(snap.base), git: lax };
  await assert.rejects(fetchBundle({ ...fetch, to: 'refs/postbox/x' }), /took a bundle git should refuse/);
  // Nor is a fetch that fails for another reason.
  /** @type {typeof git} */
  const broken = (cwd, args, o) => git(cwd, args.includes('fetch') ? [...args, '--no-such-option'] : args, o);
  forgetChecks();
  await assert.rejects(fetchBundle({ ...fetch, git: broken, to: 'refs/postbox/y' }), /took a bundle git should refuse|didn’t refuse it for its checks/);
});

test('#2592 a check of this computer’s git that can’t set itself up says so, and takes no bundle', async () => {
  const c = computers();
  const { snap, out } = await sendChild(c, 'th_1-a');
  /** @type {typeof git} A git that can’t make the check’s repositories, as on a full disk. */
  const full = (cwd, args, o) =>
    args.includes('init') ? Promise.resolve({ code: 1, stdout: '', stderr: 'fatal: no space left on device' }) : git(cwd, args, o);
  forgetChecks();
  await assert.rejects(
    fetchBundle({ repo: c.repo, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/x', git: full }),
    /couldn’t set itself up: fatal: no space left on device/,
  );
  forgetChecks();
});

test('#2592 a ref a bundle is fetched to is set only if nothing moved it while git checked the bundle', async () => {
  const c = computers();
  const { snap, out } = await sendChild(c, 'th_1-a');
  const first = run(c.repo, 'rev-list', '--max-parents=0', 'main').trim();
  /** @type {typeof git} Git, and someone who sets the same ref while the fetch into the quarantine runs. */
  const racing = async (cwd, args, o) => {
    const r = await git(cwd, args, o);
    if (cwd.includes('postbox-quarantine-') && args.includes('fetch')) run(c.repo, 'update-ref', 'refs/postbox/x', first);
    return r;
  };
  await assert.rejects(fetchBundle({ repo: c.repo, bundle: out, ref: snapshotRef(snap.base), to: 'refs/postbox/x', git: racing }));
  assert.equal(run(c.repo, 'rev-parse', 'refs/postbox/x').trim(), first, 'theirs stands');
});
