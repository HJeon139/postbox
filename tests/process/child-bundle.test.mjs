// A temporary agent’s folder on another computer (#2592; server/remote/host/child-bundle.mjs), with real git and two
// folders standing for the two computers: the snapshot goes with its whole history, later ones send only what’s new, the
// child’s branch comes back and the result’s command applies it, and a bundle that holds anything else is refused.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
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
  settingsOf,
  snapshotRef,
  takeBranch,
} from '../../server/remote/host/child-bundle.mjs';
import { closePlace, takeSnapshot } from '../../server/remote/host/child-place.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { gitsReason } from '../../server/remote/host/worktree-state.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });
/** @type {import('../../server/remote/host/child-place.mjs').Git} */
const git = (cwd, args, o) => runGit(cwd, args, { timeoutMs: 60_000, ...o });

/** A project with three commits, work not yet committed, and rules saved for its web folder; and another computer’s children. */
function computers() {
  const root = tempDir('pbbundle-');
  const repo = join(root, 'here', 'app');
  mkdirSync(join(repo, 'web', '.claude'), { recursive: true });
  run(repo, 'init', '-q', '-b', 'main');
  for (const n of [1, 2, 3]) {
    writeFileSync(join(repo, 'web', 'a.txt'), `${n}\n`);
    run(repo, 'add', '-A');
    run(repo, 'commit', '-q', '-m', `commit ${n}`);
  }
  writeFileSync(join(repo, 'web', 'a.txt'), 'not committed\n');
  writeFileSync(join(repo, '.gitignore'), '.claude/settings.local.json\n');
  writeFileSync(join(repo, 'web', '.claude', 'settings.local.json'), '{"permissions":{"deny":["Bash(git push:*)"]}}');
  return { repo, folder: join(repo, 'web'), there: join(root, 'there', 'children'), root };
}

/** The parent’s snapshot, opened on the other computer as `name`. @param {ReturnType<typeof computers>} c @param {string} name @param {string} [dir]  its worktree’s folder, by default its name */
async function sendChild(c, name, dir = name) {
  const snap = /** @type {NonNullable<Awaited<ReturnType<typeof takeSnapshot>>>} */ (await takeSnapshot(c.folder, git));
  const key = await projectKey(git, snap.repo, snap.base);
  const cache = await cacheFor(c.there, key, git);
  const out = join(c.root, `${name}.bundle`);
  const made = await bundleSnapshot({ repo: snap.repo, name, base: snap.base, have: await haveIn(cache, git), out, git });
  const place = await openFromBundle({
    cache,
    bundle: made ? out : null,
    name,
    base: snap.base,
    prefix: snap.prefix,
    dir: join(c.there, dir),
    branch: `postbox/${dir}`,
    settings: await settingsOf(snap.repo, snap.prefix),
    repos: snap.repos,
    git,
  });
  return { snap, place, made, out, cache };
}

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

test('#2592 a branch of the same name made while the child’s is fetched is never moved: the child’s is refused', async () => {
  const c = computers();
  const name = 'th_1-brisk-otter';
  const { place, snap, cache } = await sendChild(c, name);
  writeFileSync(join(place.folder, 'a.txt'), 'the child’s change\n');
  const left = await closePlace(place, { message: 'x' });
  const out = join(c.root, 'back.bundle');
  await bundleBranch({ cache, branch: left.branch, base: snap.base, out, git });
  // Someone makes the branch between Postbox’s look and its fetch.
  /** @type {typeof git} */
  const racing = async (cwd, args, o) => {
    if (args.includes('fetch')) run(c.repo, 'branch', `postbox/${name}`, snap.base);
    return git(cwd, args, o);
  };
  await assert.rejects(takeBranch({ repo: c.repo, bundle: out, branch: `postbox/${name}`, name, base: snap.base, git: racing }), /already/);
  assert.equal(run(c.repo, 'rev-parse', `postbox/${name}`).trim(), snap.base, 'theirs is as they made it');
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

test('#2592 a bundle is hashed as git writes it: the size and SHA-256 it gives are the file’s', async () => {
  const c = computers();
  const { snap } = await sendChild(c, 'th_1-a');
  const out = join(c.root, 'again.bundle');
  const sum = await bundleSnapshot({ repo: snap.repo, name: 'th_1-b', base: snap.base, have: [], out, git });
  const bytes = readFileSync(out);
  assert.deepEqual(sum, { size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  assert.equal(statSync(out).mode & 0o777, 0o600);
});
