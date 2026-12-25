// What a temporary agent leaves that git ignores (#2594, server/remote/host/child-keep.mjs), on real repositories: what’s
// new to its parent’s folder is kept beside the worktrees as it closes, and what its parent has already isn’t.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closePlace, openPlace } from '../../server/remote/host/child-place.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A repository that ignores a scratch folder and installed packages, with packages installed. */
function repo() {
  const top = tempDir('pb-keep-repo-');
  run(top, 'init', '-q', '-b', 'main');
  writeFileSync(join(top, '.gitignore'), 'scratch\nnode_modules/\n'); // scratch as a name: a link there is ignored too
  writeFileSync(join(top, 'a.txt'), 'a\n');
  run(top, 'add', '-A');
  run(top, 'commit', '-q', '-m', 'first');
  mkdirSync(join(top, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(top, 'node_modules', 'pkg', 'index.js'), 'x\n');
  return top;
}

/** A child’s worktree of it, by name. @param {string} top @param {string} name */
async function child(top, name) {
  const root = tempDir('pb-keep-wt-');
  const place = /** @type {any} */ (await openPlace({ folder: top, dir: join(root, 'children', name), branch: `postbox/${name}` }));
  return { root, place };
}

test('files it left that git ignores are kept beside the worktrees and named, but those its parent has are not', async () => {
  const top = repo();
  const { root, place } = await child(top, 'brisk-otter');
  mkdirSync(join(place.dir, 'scratch'));
  writeFileSync(join(place.dir, 'scratch', 'report.md'), 'found it\n');
  mkdirSync(join(place.dir, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(place.dir, 'node_modules', 'pkg', 'index.js'), 'x\n');
  writeFileSync(join(place.dir, 'node_modules', 'pkg', 'extra.js'), 'new\n');
  mkdirSync(join(place.dir, 'scratch', 'tool', 'node_modules'), { recursive: true });
  writeFileSync(join(place.dir, 'scratch', 'tool', 'node_modules', 'dep.js'), 'dep\n');
  const left = await closePlace(place, { message: 'What @brisk-otter left' });
  const kept = join(root, 'children', 'kept', 'brisk-otter');
  assert.deepEqual(left, { branch: null, files: [], more: 0, kept: { dir: kept, files: ['scratch/report.md'], more: 0 } });
  assert.equal(readFileSync(join(kept, 'scratch', 'report.md'), 'utf8'), 'found it\n');
  assert.equal(existsSync(join(kept, 'node_modules')), false, 'installed packages, at any depth, are no one’s work');
  assert.equal(existsSync(join(kept, 'scratch', 'tool', 'node_modules')), false);
  assert.equal(existsSync(place.dir), false);
});

test('a child that left nothing git ignores keeps nothing, and makes no kept folder', async () => {
  const top = repo();
  const { root, place } = await child(top, 'calm-heron');
  writeFileSync(join(place.dir, 'b.txt'), 'b\n');
  assert.deepEqual(await closePlace(place, { message: 'x' }), { branch: 'postbox/calm-heron', files: ['b.txt'], more: 0 });
  assert.equal(existsSync(join(root, 'children', 'kept')), false);
});

test('a file at the same path as its parent’s is kept when it differs, and the parent’s linked scratch folder is read through', async () => {
  const top = repo();
  const real = tempDir('pb-keep-real-');
  writeFileSync(join(real, 'draft.md'), 'theirs\n');
  symlinkSync(real, join(top, 'scratch'));
  const { root, place } = await child(top, 'quiet-maple');
  mkdirSync(join(place.dir, 'scratch'));
  writeFileSync(join(place.dir, 'scratch', 'draft.md'), 'mine, longer\n');
  writeFileSync(join(place.dir, 'scratch', 'new.md'), 'new\n');
  const left = await closePlace(place, { message: 'x' });
  assert.deepEqual(left.kept?.files, ['scratch/draft.md', 'scratch/new.md']);
  assert.equal(readFileSync(join(root, 'children', 'kept', 'quiet-maple', 'scratch', 'draft.md'), 'utf8'), 'mine, longer\n');
});

test('a link of the child’s is never followed out of its worktree, even where its parent has a real folder of that name', async () => {
  const top = repo();
  mkdirSync(join(top, 'scratch'));
  const outside = tempDir('pb-keep-outside-');
  writeFileSync(join(outside, 'precious.txt'), 'stay\n');
  const { place } = await child(top, 'brave-finch');
  symlinkSync(outside, join(place.dir, 'scratch'));
  await closePlace(place, { message: 'x' });
  assert.equal(readFileSync(join(outside, 'precious.txt'), 'utf8'), 'stay\n', 'the file outside stays where it is');
});

test('a kept folder there already, or a git that can’t list what it ignores, keeps the worktree whole and says why', async () => {
  const top = repo();
  const { root, place } = await child(top, 'lucky-cove');
  mkdirSync(join(place.dir, 'scratch'));
  writeFileSync(join(place.dir, 'scratch', 'log.txt'), 'ran\n');
  mkdirSync(join(root, 'children', 'kept', 'lucky-cove'), { recursive: true });
  const left = await closePlace(place, { message: 'x' });
  assert.match(left.why ?? '', /is there already, so nothing was kept there/);
  assert.equal(readFileSync(join(place.dir, 'scratch', 'log.txt'), 'utf8'), 'ran\n');
  const failing = (/** @type {string} */ cwd, /** @type {string[]} */ args, /** @type {any} */ o) =>
    args.includes('--ignored') ? Promise.resolve({ code: 128, stdout: '', stderr: 'fatal: broken' }) : runGit(cwd, args, o);
  const again = await closePlace(place, { message: 'x', git: failing });
  assert.match(again.why ?? '', /git couldn’t list what it ignores: fatal: broken/);
  assert.ok(existsSync(place.dir), 'the worktree stays');
});

test('a keep that fails partway says where the files it moved are', { skip: process.getuid?.() === 0 && 'root moves a read-only folder anyway' }, async () => {
  const top = repo();
  mkdirSync(join(top, 'scratch'));
  const { root, place } = await child(top, 'gentle-fern');
  mkdirSync(join(place.dir, 'scratch', 'sub'), { recursive: true });
  writeFileSync(join(place.dir, 'scratch', 'a.txt'), 'a\n');
  writeFileSync(join(place.dir, 'scratch', 'sub', 'b.txt'), 'b\n');
  chmodSync(join(place.dir, 'scratch', 'sub'), 0o555); // its file can’t be taken out of it
  try {
    const left = await closePlace(place, { message: 'x' });
    const kept = join(root, 'children', 'kept', 'gentle-fern');
    assert.match(left.why ?? '', new RegExp(`What it moved before that is in ${kept.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    assert.equal(readFileSync(join(kept, 'scratch', 'a.txt'), 'utf8'), 'a\n');
  } finally {
    chmodSync(join(place.dir, 'scratch', 'sub'), 0o755);
  }
});

test('a file counts as its parent’s only by size and time, or by its bytes: each other case is kept', async () => {
  const top = repo();
  mkdirSync(join(top, 'scratch'));
  const big = (/** @type {string} */ c) => c.repeat(70 * 1024);
  const parent = { 'longer.txt': 'abc', 'edited.txt': 'abc', 'touched.txt': 'abc', 'big.txt': big('a') };
  for (const [name, text] of Object.entries(parent)) writeFileSync(join(top, 'scratch', name), text);
  const { place } = await child(top, 'keen-wren');
  const mine = { 'longer.txt': 'abcd', 'edited.txt': 'xyz', 'touched.txt': 'abc', 'big.txt': big('b') };
  mkdirSync(join(place.dir, 'scratch'));
  for (const [name, text] of Object.entries(mine)) writeFileSync(join(place.dir, 'scratch', name), text);
  const at = new Date(2025, 5, 1); // whole seconds, which every file system keeps alike
  for (const name of ['longer.txt', 'big.txt']) for (const d of [top, place.dir]) utimesSync(join(d, 'scratch', name), at, at); // the same time as the parent’s
  for (const name of ['edited.txt', 'touched.txt']) utimesSync(join(place.dir, 'scratch', name), new Date(2020, 0, 1), new Date(2020, 0, 1));
  const left = await closePlace(place, { message: 'x' });
  // longer.txt: another size at the same time; edited.txt: the same size, another time, other bytes. touched.txt has the
  // parent’s bytes at another time, and big.txt, past what’s read, the parent’s size and time: neither is kept.
  assert.deepEqual(left.kept?.files, ['scratch/edited.txt', 'scratch/longer.txt']);
});

test('a kept folder that’s a link is refused before anything moves, and the worktree stays whole', async () => {
  const top = repo();
  const { root, place } = await child(top, 'proud-lynx');
  mkdirSync(join(place.dir, 'scratch'));
  writeFileSync(join(place.dir, 'scratch', 'log.txt'), 'ran\n');
  const elsewhere = tempDir('pb-keep-elsewhere-');
  symlinkSync(elsewhere, join(root, 'children', 'kept'));
  const left = await closePlace(place, { message: 'x' });
  assert.match(left.why ?? '', /isn’t a folder, so nothing was kept there/);
  assert.equal(readFileSync(join(place.dir, 'scratch', 'log.txt'), 'utf8'), 'ran\n');
  assert.equal(existsSync(join(elsewhere, 'proud-lynx')), false, 'nothing went through the link');
});

test('a folder that holds only what git ignores, which git lists with what’s in it, is kept whole, once', async () => {
  const top = repo();
  const { root, place } = await child(top, 'quiet-maple');
  mkdirSync(join(place.dir, 'logs', 'scratch'), { recursive: true }); // logs holds only scratch, which git ignores
  writeFileSync(join(place.dir, 'logs', 'scratch', 'run.txt'), 'ran\n');
  const left = await closePlace(place, { message: 'x' });
  assert.equal(left.why, undefined, left.why);
  assert.deepEqual(left.kept, { dir: join(root, 'children', 'kept', 'quiet-maple'), files: ['logs/'], more: 0 });
  assert.equal(readFileSync(join(root, 'children', 'kept', 'quiet-maple', 'logs', 'scratch', 'run.txt'), 'utf8'), 'ran\n');
});
