// A child agent’s worktree (#1614, server/child-worktree.mjs), on real repositories: it starts with what its parent’s
// folder holds, changes nothing there, and leaves a branch only when it changed something.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { closePlace, dropPlace, inPlace, keepOut, openPlace } from '../../server/child-worktree.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A repository with a commit, a staged change, a later one to the same file, a new file and an ignored one. */
function repo() {
  const top = tempDir('pb-child-repo-');
  run(top, 'init', '-q', '-b', 'main');
  writeFileSync(join(top, '.gitignore'), 'secret.env\n.claude/settings.local.json\n');
  mkdirSync(join(top, 'app'));
  writeFileSync(join(top, 'app', 'a.txt'), 'committed\n');
  run(top, 'add', '-A');
  run(top, 'commit', '-q', '-m', 'first');
  writeFileSync(join(top, 'app', 'a.txt'), 'committed\nstaged\n');
  run(top, 'add', '-A');
  writeFileSync(join(top, 'app', 'a.txt'), 'committed\nstaged\nchanged\n');
  writeFileSync(join(top, 'app', 'new.txt'), 'new\n');
  writeFileSync(join(top, 'secret.env'), 'KEY=1\n');
  const state = () => [run(top, 'status', '--short'), run(top, 'diff'), run(top, 'diff', '--cached'), run(top, 'stash', 'list')];
  return { top, state };
}
const at = (/** @type {string} */ name) => ({ dir: join(tempDir('pb-child-wt-'), name), branch: `postbox/${name}` });
const branches = (/** @type {string} */ top) => run(top, 'branch', '--format=%(refname:short)').trim().split('\n');

test('it starts with everything its parent’s folder holds but what git ignores, and nothing changes there', async () => {
  const { top, state } = repo();
  const before = state();
  const place = /** @type {any} */ (await openPlace({ folder: join(top, 'app'), ...at('brisk-otter') }));
  assert.equal(place.folder, join(place.dir, 'app/'), 'the same folder within it');
  assert.equal(readFileSync(join(place.folder, 'a.txt'), 'utf8'), 'committed\nstaged\nchanged\n');
  assert.equal(readFileSync(join(place.folder, 'new.txt'), 'utf8'), 'new\n');
  assert.equal(existsSync(join(place.dir, 'secret.env')), false);
  assert.deepEqual(state(), before);
});

test('the rules saved for the folder come with it, though git ignores them: without them it would be denied less', async () => {
  const { top } = repo();
  const rules = '{"permissions":{"deny":["Bash(rm:*)"]}}';
  for (const folder of [top, join(top, 'app')]) {
    mkdirSync(join(folder, '.claude'));
    writeFileSync(join(folder, '.claude', 'settings.local.json'), rules);
  }
  const place = /** @type {any} */ (await openPlace({ folder: join(top, 'app'), ...at('calm-heron') }));
  for (const folder of [place.dir, place.folder]) assert.equal(readFileSync(join(folder, '.claude', 'settings.local.json'), 'utf8'), rules);
});

test('what it left, committed or not, on its branch or off it, is on its branch when it closes, and its worktree is gone', async () => {
  const { top, state } = repo();
  const before = state();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('quiet-maple') }));
  run(place.dir, 'checkout', '-q', '--detach');
  writeFileSync(join(place.dir, 'one.txt'), '1\n');
  run(place.dir, 'add', '-A');
  run(place.dir, 'commit', '-q', '-m', 'its own');
  writeFileSync(join(place.dir, 'two.txt'), '2\n');
  const left = await closePlace(place, { message: 'What @quiet-maple left' });
  assert.deepEqual(left, { branch: 'postbox/quiet-maple', files: ['one.txt', 'two.txt'], more: 0 });
  assert.equal(run(top, 'show', 'postbox/quiet-maple:two.txt'), '2\n');
  assert.equal(existsSync(place.dir), false);
  assert.equal(run(top, 'worktree', 'list').trim().split('\n').length, 1);
  assert.deepEqual(state(), before);
});

test('one that changed nothing leaves no branch', async () => {
  const { top } = repo();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('still-pond') }));
  assert.deepEqual(await closePlace(place, { message: 'x' }), { branch: null, files: [], more: 0 });
  assert.deepEqual(branches(top), ['main']);
});

test('one that never started leaves nothing, and two from one folder share nothing', async () => {
  const { top } = repo();
  const [a, b] = /** @type {any[]} */ (await Promise.all([openPlace({ folder: top, ...at('red-fox') }), openPlace({ folder: top, ...at('blue-jay') })]));
  writeFileSync(join(a.dir, 'app', 'a.txt'), 'a\n');
  writeFileSync(join(b.dir, 'app', 'a.txt'), 'b\n');
  assert.equal((await closePlace(a, { message: 'a' })).branch, 'postbox/red-fox');
  assert.equal(readFileSync(join(b.dir, 'app', 'a.txt'), 'utf8'), 'b\n');
  await dropPlace(b);
  assert.deepEqual(branches(top), ['main', 'postbox/red-fox']);
  assert.equal(existsSync(b.dir), false);
});

test('a folder with no repository, or one with no commit yet, has none to make', async () => {
  assert.equal(await openPlace({ folder: tempDir('pb-child-none-'), ...at('x') }), null);
  const empty = tempDir('pb-child-empty-');
  run(empty, 'init', '-q');
  assert.equal(await openPlace({ folder: empty, ...at('y') }), null);
});

test('a path to its parent’s folder in its task is the same one in its copy, however the folder is spelled', async () => {
  const { top } = repo();
  const real = realpathSync.native(top);
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('warm-cove') }));
  const task = `Fix ${top}/app/a.txt and \`${real}/app/new.txt\` in ${top}. Not ${top}-old/a.txt, nor ${top}.bak.`;
  assert.equal(inPlace(task, place), `Fix ${place.dir}/app/a.txt and \`${place.dir}/app/new.txt\` in ${place.dir}. Not ${top}-old/a.txt, nor ${top}.bak.`);
});

test('its edits are kept out of its parent’s folder, unless its own copy is in there', () => {
  assert.deepEqual(keepOut(/** @type {any} */ ({ repos: ['/nowhere/repo'], dir: '/nowhere/data/w' })), ['Edit(//nowhere/repo/**)']);
  assert.deepEqual(keepOut(/** @type {any} */ ({ repos: ['/nowhere/repo'], dir: '/nowhere/repo/data/w' })), []);
});
