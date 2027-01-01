// A bundle from another computer is fetched where no config but Postbox’s own is read (#2592;
// designs/architecture/child-sessions.md, “On another computer”, the third security rule): what the repository it goes
// into says can neither weaken git’s checks of it nor fetch something else in its place.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { deflateSync } from 'node:zlib';
import { fetchBundle } from '../../server/remote/host/child-bundle.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { git } from './child-bundle-setup.mjs';

const g = (/** @type {string} */ cwd, /** @type {string[]} */ ...a) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...a], { cwd, encoding: 'utf8' }).trim();

/** Writes an object as git stores one, loose, without git. @param {string} repo @param {string} type @param {Buffer} body */
function store(repo, type, body) {
  const object = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]);
  const id = createHash('sha1').update(object).digest('hex');
  mkdirSync(join(repo, '.git', 'objects', id.slice(0, 2)), { recursive: true });
  writeFileSync(join(repo, '.git', 'objects', id.slice(0, 2), id.slice(2)), deflateSync(object));
  return id;
}

/** A bundle of one commit git’s checks refuse, a commit with no email, and a repository to fetch it into. */
function badBundle() {
  const root = tempDir('pbquar-');
  const from = join(root, 'from');
  mkdirSync(from);
  g(from, 'init', '-q');
  const tree = store(from, 'tree', Buffer.alloc(0));
  const bad = store(from, 'commit', Buffer.from(`tree ${tree}\nauthor nobody 1 +0000\ncommitter nobody 1 +0000\n\nbad\n`));
  g(from, 'update-ref', 'refs/heads/bad', bad);
  const bundle = join(root, 'bad.bundle');
  g(from, 'bundle', 'create', bundle, 'refs/heads/bad');
  const into = join(root, 'cache.git');
  mkdirSync(into);
  g(into, 'init', '-q', '--bare');
  return { root, bad, bundle, into };
}

test('#2592 a skip list in the repository’s config, or in one it includes, never lets a refused object in', async () => {
  for (const how of ['fetch.fsck.skipList', 'fsck.skipList', 'include']) {
    const { root, bad, bundle, into } = badBundle();
    const skip = join(root, 'skip');
    writeFileSync(skip, `${bad}\n`);
    if (how === 'include') {
      writeFileSync(join(root, 'inc'), `[fetch "fsck"]\n\tskipList = ${skip}\n`);
      g(into, 'config', 'include.path', join(root, 'inc'));
    } else g(into, 'config', how, skip);
    await assert.rejects(fetchBundle({ repo: into, bundle, ref: 'refs/heads/bad', to: 'refs/x', at: bad, git }), how);
    assert.throws(() => g(into, 'rev-parse', '--verify', 'refs/x'), `${how}: nothing was fetched`);
  }
});

test('#2592 a URL rewrite in the repository’s config never fetches another repository in place of the bundle', async () => {
  const root = tempDir('pbquar-');
  const from = join(root, 'from');
  mkdirSync(from);
  g(from, 'init', '-q');
  writeFileSync(join(from, 'f'), 'mine\n');
  g(from, 'add', 'f');
  g(from, 'commit', '-qm', 'mine');
  const mine = g(from, 'rev-parse', 'HEAD');
  g(from, 'update-ref', 'refs/heads/b', mine);
  const bundle = join(root, 'b.bundle');
  g(from, 'bundle', 'create', bundle, 'refs/heads/b');
  const other = join(root, 'other');
  mkdirSync(other);
  g(other, 'init', '-q');
  writeFileSync(join(other, 'f'), 'other\n');
  g(other, 'add', 'f');
  g(other, 'commit', '-qm', 'other');
  g(other, 'update-ref', 'refs/heads/b', g(other, 'rev-parse', 'HEAD'));
  const into = join(root, 'cache.git');
  mkdirSync(into);
  g(into, 'init', '-q', '--bare');
  g(into, 'config', `url.${other}/.insteadOf`, bundle);
  const got = await fetchBundle({ repo: into, bundle, ref: 'refs/heads/b', to: 'refs/x', at: mine, git }).catch(() => null);
  if (got) assert.equal(g(into, 'rev-parse', 'refs/x'), mine, 'the ref is the bundle’s commit');
  else assert.throws(() => g(into, 'rev-parse', '--verify', 'refs/x'));
});

test('#2592 a cache that names other object stores takes no bundle: their objects were never checked', async () => {
  const { root, bad, bundle, into } = badBundle();
  const elsewhere = join(root, 'elsewhere.git');
  mkdirSync(elsewhere);
  g(elsewhere, 'init', '-q', '--bare');
  writeFileSync(join(into, 'objects', 'info', 'alternates'), `${join(elsewhere, 'objects')}\n`);
  await assert.rejects(fetchBundle({ repo: into, bundle, ref: 'refs/heads/bad', to: 'refs/x', at: bad, cache: true, git }), /names other object stores/);
});

test('#2592 a bundle with more than the one head, or whose head isn’t the commit asked for, is refused', async () => {
  const { root, bad, into } = badBundle();
  const from = join(root, 'from');
  writeFileSync(join(from, 'f'), 'x\n');
  g(from, 'add', 'f');
  g(from, 'commit', '-qm', 'ok');
  const ok = g(from, 'rev-parse', 'HEAD');
  g(from, 'update-ref', 'refs/heads/ok', ok);
  g(from, 'update-ref', 'refs/heads/also', ok);
  const two = join(root, 'two.bundle');
  g(from, 'bundle', 'create', two, 'refs/heads/ok', 'refs/heads/also');
  await assert.rejects(fetchBundle({ repo: into, bundle: two, ref: 'refs/heads/ok', to: 'refs/x', git }), /something other than the branch/);
  const one = join(root, 'one.bundle');
  g(from, 'bundle', 'create', one, 'refs/heads/ok');
  await assert.rejects(fetchBundle({ repo: into, bundle: one, ref: 'refs/heads/ok', to: 'refs/x', at: bad, git }), /something other than the branch/);
  assert.equal(await fetchBundle({ repo: into, bundle: one, ref: 'refs/heads/ok', to: 'refs/x', at: ok, git }), ok);
});

test('#2592 the quarantine goes when the fetch is done, and a bundle swapped after it’s read is refused', async () => {
  const { root, bad, bundle, into } = badBundle();
  const from = join(root, 'from');
  writeFileSync(join(from, 'f'), 'x\n');
  g(from, 'add', 'f');
  g(from, 'commit', '-qm', 'one');
  const one = g(from, 'rev-parse', 'HEAD');
  g(from, 'update-ref', 'refs/heads/b', one);
  const first = join(root, 'one.bundle');
  g(from, 'bundle', 'create', first, 'refs/heads/b');
  writeFileSync(join(from, 'f'), 'y\n');
  g(from, 'commit', '-qam', 'two');
  g(from, 'update-ref', 'refs/heads/b', g(from, 'rev-parse', 'HEAD'));
  const second = join(root, 'two.bundle');
  g(from, 'bundle', 'create', second, 'refs/heads/b');
  const leftovers = () => readdirSync(into).filter((n) => n.startsWith('postbox-quarantine-'));
  assert.equal(await fetchBundle({ repo: into, bundle: first, ref: 'refs/heads/b', to: 'refs/x', at: one, git }), one);
  assert.deepEqual(leftovers(), [], 'no quarantine is left after a fetch');
  await assert.rejects(fetchBundle({ repo: into, bundle, ref: 'refs/heads/bad', to: 'refs/y', at: bad, git }));
  assert.deepEqual(leftovers(), [], 'nor after a refused one');
  // The file is read once to say what it holds, and once to fetch: one swapped between the two is refused.
  const moving = join(root, 'moving.bundle');
  copyFileSync(first, moving);
  /** @type {typeof git} */
  const swapping = async (cwd, args, o) => {
    const r = await git(cwd, args, o);
    if (args.includes('list-heads')) copyFileSync(second, moving);
    return r;
  };
  await assert.rejects(fetchBundle({ repo: into, bundle: moving, ref: 'refs/heads/b', to: 'refs/z', git: swapping }), /something other than the branch/);
});
