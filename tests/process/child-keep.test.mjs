// What a temporary agent leaves that git ignores (#2594, server/remote/host/child-keep.mjs), on real repositories: what’s
// new to its parent’s folder is kept beside the worktrees as it closes, and what its parent has already isn’t.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closePlace, openPlace } from '../../server/remote/host/child-place.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A repository that ignores a scratch folder and installed packages, with packages installed. */
function repo() {
  const top = tempDir('pb-keep-repo-');
  run(top, 'init', '-q', '-b', 'main');
  writeFileSync(join(top, '.gitignore'), 'scratch/\nnode_modules/\n');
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
  const left = await closePlace(place, { message: 'What @brisk-otter left' });
  const kept = join(root, 'children', 'kept', 'brisk-otter');
  assert.deepEqual(left, { branch: null, files: [], more: 0, kept: { dir: kept, files: ['node_modules/pkg/extra.js', 'scratch/'], more: 0 } });
  assert.equal(readFileSync(join(kept, 'scratch', 'report.md'), 'utf8'), 'found it\n');
  assert.equal(existsSync(join(kept, 'node_modules', 'pkg', 'index.js')), false, 'its parent has that one');
  assert.equal(existsSync(place.dir), false);
});

test('a child that left nothing git ignores keeps nothing, and makes no kept folder', async () => {
  const top = repo();
  const { root, place } = await child(top, 'calm-heron');
  writeFileSync(join(place.dir, 'b.txt'), 'b\n');
  assert.deepEqual(await closePlace(place, { message: 'x' }), { branch: 'postbox/calm-heron', files: ['b.txt'], more: 0 });
  assert.equal(existsSync(join(root, 'children', 'kept')), false);
});
