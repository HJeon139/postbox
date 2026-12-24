// A child agent’s worktree (#1614, server/child-worktree.mjs), on real repositories: it starts with what its parent’s
// folder holds, changes nothing there, and leaves a branch only when it changed something.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { applyCommand, dropCommand, inPlace, keepOut } from '../../server/child-worktree.mjs';
import { closePlace, dropPlace, openPlace } from '../../server/remote/host/child-place.mjs';
import { runGit } from '../../server/remote/host/git-run.mjs';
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
  assert.equal(place.folder, join(place.dir, 'app'), 'the same folder within it, with no trailing slash');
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

/** A child that changes its copy as `change` does and closes: the place, for the commands its parent is given. */
async function childThat(/** @type {string} */ top, /** @type {string} */ name, /** @type {(dir: string) => void} */ change) {
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at(name) }));
  const close = () => {
    change(place.dir);
    return closePlace(place, { message: 'Left' });
  };
  return { place, close };
}
/** Runs a command as an agent’s shell does, from another folder. @returns {number} its exit code */
const shell = (/** @type {string} */ command) => spawnSync('bash', ['-o', 'pipefail', '-c', command], { cwd: tempDir('pb-child-cwd-') }).status ?? -1;

test('the command its parent is given applies its changes alone, over uncommitted work, whatever git is set to', async () => {
  const made = repo();
  const top = `${made.top} it’s “one” $HOME'`;
  renameSync(made.top, top);
  run(top, 'config', 'diff.noprefix', 'true');
  run(top, 'config', 'color.ui', 'always');
  run(top, 'config', 'diff.external', 'false');
  const staged = run(top, 'diff-index', '--cached', 'HEAD');
  const bytes = Buffer.from([0, 1, 2, 255, 0, 10]);
  const { place, close } = await childThat(top, 'brisk-otter', (dir) => {
    writeFileSync(join(dir, 'app', 'a.txt'), 'first\ncommitted\nstaged\nchanged\n');
    writeFileSync(join(dir, 'pic.bin'), bytes);
    rmSync(join(dir, 'app', 'new.txt'));
  });
  await close();
  assert.equal(shell(applyCommand(place)), 0);
  assert.equal(readFileSync(join(top, 'app', 'a.txt'), 'utf8'), 'first\ncommitted\nstaged\nchanged\n');
  assert.deepEqual(readFileSync(join(top, 'pic.bin')), bytes);
  assert.equal(existsSync(join(top, 'app', 'new.txt')), false);
  assert.equal(run(top, 'diff-index', '--cached', 'HEAD'), staged, 'what was staged still is, and nothing more');
  assert.equal(shell(dropCommand(place)), 0);
  assert.deepEqual(branches(top), ['main']);
});

test('changes that don’t fit its parent’s files any more change none of them', async () => {
  const { top, state } = repo();
  const both = await childThat(top, 'calm-heron', (dir) => {
    writeFileSync(join(dir, 'added.txt'), 'added\n');
    writeFileSync(join(dir, 'app', 'a.txt'), 'committed\nstaged\ntheirs\n');
  });
  await both.close();
  writeFileSync(join(top, 'app', 'a.txt'), 'committed\nstaged\nmine\n');
  const before = state();
  assert.notEqual(shell(applyCommand(both.place)), 0);
  assert.deepEqual(state(), before);
  assert.equal(existsSync(join(top, 'added.txt')), false, 'not even the one that fits');
});

test('two children that changed one file: both apply where they changed other lines, and the second not at all where the same', async () => {
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
  const wrote = (/** @type {number} */ i, /** @type {string} */ text) => (/** @type {string} */ dir) =>
    writeFileSync(join(dir, 'long.txt'), `${lines.with(i, text).join('\n')}\n`);
  const { top, state } = repo();
  writeFileSync(join(top, 'long.txt'), `${lines.join('\n')}\n`);
  const all = [
    await childThat(top, 'one-elm', wrote(1, 'one')),
    await childThat(top, 'two-elm', wrote(18, 'two')),
    await childThat(top, 'three-elm', wrote(1, 'three')),
  ];
  for (const c of all) await c.close();
  assert.equal(shell(applyCommand(all[0].place)), 0);
  assert.equal(shell(applyCommand(all[1].place)), 0);
  assert.equal(readFileSync(join(top, 'long.txt'), 'utf8'), `${lines.with(1, 'one').with(18, 'two').join('\n')}\n`);
  const before = [state(), readFileSync(join(top, 'long.txt'), 'utf8')];
  assert.notEqual(shell(applyCommand(all[2].place)), 0);
  assert.deepEqual([state(), readFileSync(join(top, 'long.txt'), 'utf8')], before);
});

test('an edit made in the same second as the last commit, that leaves a file as long as it was, is in the copy', async () => {
  const { top } = repo();
  run(top, 'add', '-A');
  run(top, 'commit', '-q', '-m', 'all');
  writeFileSync(join(top, 'app', 'a.txt'), 'COMMITTED\nstaged\nchanged\n');
  // git tells such an edit by its index being no newer than the file. Both are older than the copy made of the index.
  const then = new Date(Math.floor(Date.now() / 1000) * 1000 - 5000);
  run(top, 'config', 'core.trustctime', 'false');
  const entry = join(top, '.git', 'index');
  utimesSync(join(top, 'app', 'a.txt'), then, then);
  rmSync(entry);
  writeFileSync(join(top, 'app', 'a.txt'), 'committed\nstaged\nchanged\n');
  utimesSync(join(top, 'app', 'a.txt'), then, then);
  run(top, 'add', '-A');
  writeFileSync(join(top, 'app', 'a.txt'), 'COMMITTED\nstaged\nchanged\n');
  utimesSync(join(top, 'app', 'a.txt'), then, then);
  utimesSync(entry, then, then);
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('early-tulip') }));
  assert.equal(readFileSync(join(place.dir, 'app', 'a.txt'), 'utf8'), 'COMMITTED\nstaged\nchanged\n');
});

test('a repository nested in its parent’s folder, with a commit or without, is left out of its copy, and named (#2405)', async () => {
  const { top, state } = repo();
  mkdirSync(join(top, 'scratch'));
  writeFileSync(join(top, 'scratch', 'notes.txt'), 'kept\n');
  for (const name of ['empty', 'cloned']) run(top, 'init', '-q', join('scratch', name));
  writeFileSync(join(top, 'scratch', 'empty', 'b.txt'), 'b\n');
  run(join(top, 'scratch', 'cloned'), 'commit', '-q', '--allow-empty', '-m', 'its own');
  const before = state();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('calm-finch') }));
  assert.deepEqual(place.without, ['scratch/cloned/', 'scratch/empty/']);
  assert.equal(readFileSync(join(place.dir, 'scratch', 'notes.txt'), 'utf8'), 'kept\n');
  assert.deepEqual([existsSync(join(place.dir, 'scratch', 'empty')), existsSync(join(place.dir, 'scratch', 'cloned'))], [false, false]);
  assert.deepEqual(state(), before);
  assert.deepEqual(await closePlace(place, { message: 'x' }), { branch: null, files: [], more: 0 });
});

test('a child that made a repository in its copy keeps its worktree, since a branch can’t hold it', async () => {
  const { top } = repo();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('calm-finch') }));
  assert.equal(place.without, undefined);
  run(place.dir, 'init', '-q', 'made');
  run(join(place.dir, 'made'), 'commit', '-q', '--allow-empty', '-m', 'its own');
  const left = await closePlace(place, { message: 'x' });
  assert.match(left.why ?? '', /holds a repository of its own, made\//);
  assert.ok(existsSync(join(place.dir, 'made')));
});

test('a start refused for a branch already there leaves that branch, as the person’s own of the same name (#2592)', async () => {
  const { top } = repo();
  const { dir, branch } = at('brisk-otter');
  run(top, 'branch', branch);
  const theirs = run(top, 'rev-parse', branch).trim();
  await assert.rejects(openPlace({ folder: join(top, 'app'), dir, branch }));
  assert.equal(run(top, 'rev-parse', branch).trim(), theirs, 'their branch is as they made it');
});

test('a start that fails after git made its branch takes that branch away (#2592)', async () => {
  const { top } = repo();
  const { dir, branch } = at('brisk-otter');
  /** @type {typeof runGit} Git that makes the worktree and its branch, then says the checkout failed. */
  const failing = async (cwd, args, o) => {
    const r = await runGit(cwd, args, o);
    return args.includes('worktree') && args.includes('add') ? { code: 1, stdout: '', stderr: 'fatal: the disk is full' } : r;
  };
  await assert.rejects(openPlace({ folder: join(top, 'app'), dir, branch, git: failing }), /the disk is full/);
  assert.deepEqual(branches(top), ['main'], 'no branch');
  assert.equal(existsSync(dir), false, 'no folder');
});
