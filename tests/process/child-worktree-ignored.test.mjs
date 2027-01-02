// A path in a temporary agent’s task that isn’t in its copy, because git ignores it, stays its starter’s (#2594;
// designs/architecture/child-sessions.md, “An ignored input”): whether git ignores it is asked where the copy is, of
// the repository its snapshot came from, and every other path to the starter’s folder still becomes the copy’s.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inPlace, keepOut, keptNote, pathsIn } from '../../server/child-worktree.mjs';
import { ignoredOf } from '../../server/remote/host/child-ignored.mjs';
import { openPlace } from '../../server/remote/host/child-place.mjs';
import { tempDir } from '../temp-dirs.mjs';

const run = (/** @type {string} */ cwd, /** @type {string[]} */ ...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', ...args], { cwd, encoding: 'utf8' });

/** A repository whose ignored scratch folder holds a draft, beside a tracked file and a new one git doesn’t ignore. */
function repo(prefix = 'pb-ignored-repo-') {
  const top = tempDir(prefix);
  run(top, 'init', '-q', '-b', 'main');
  writeFileSync(join(top, '.gitignore'), 'scratch/\n*.log\n');
  mkdirSync(join(top, 'app'));
  writeFileSync(join(top, 'app', 'a.txt'), 'tracked\n');
  run(top, 'add', '-A');
  run(top, 'commit', '-q', '-m', 'first');
  writeFileSync(join(top, 'app', 'new.txt'), 'new\n');
  mkdirSync(join(top, 'scratch'));
  writeFileSync(join(top, 'scratch', 'draft.md'), 'draft\n');
  const state = () => [run(top, 'status', '--short', '--ignored'), run(top, 'diff'), run(top, 'diff', '--cached'), run(top, 'stash', 'list')];
  return { top, state };
}
const at = (/** @type {string} */ name) => ({ dir: join(tempDir('pb-ignored-wt-'), name), branch: `postbox/${name}` });

/** The task as its child gets it: each path asked about where the copy is, then rewritten. @param {string} task @param {any} place */
const childsTask = async (task, place) => inPlace(task, place, await ignoredOf(place, pathsIn(task, place)));

test('an ignored draft in its starter’s folder keeps its starter’s path, and a tracked file’s path becomes the copy’s', async () => {
  const { top, state } = repo();
  const before = state();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('brisk-otter') }));
  const task = `Read ${top}/scratch/draft.md and fix ${top}/app/a.txt.`;
  assert.equal(await childsTask(task, place), `Read ${top}/scratch/draft.md and fix ${place.dir}/app/a.txt.`);
  assert.deepEqual(state(), before, 'asking changes nothing in its starter’s folder');
});

test('an ignored folder its starter’s folder has, with or without its slash, and an ignored file there, keep its starter’s path', async () => {
  const { top } = repo();
  writeFileSync(join(top, 'run.log'), 'the log\n');
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('calm-heron') }));
  const task = `Use ${top}/scratch, ${top}/scratch/ and ${top}/run.log too.`;
  assert.equal(await childsTask(task, place), task);
});

test('an ignored path that isn’t there yet, such as a report to write, becomes the copy’s, where the child’s work is kept', async () => {
  const { top, state } = repo();
  const before = state();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('keen-lark') }));
  const task = `Read ${top}/scratch/draft.md, write your report to ${top}/scratch/report.md and the log to ${top}/out/run.log.`;
  assert.equal(
    await childsTask(task, place),
    `Read ${top}/scratch/draft.md, write your report to ${place.dir}/scratch/report.md and the log to ${place.dir}/out/run.log.`,
  );
  assert.deepEqual(state(), before, 'asking changes nothing in its starter’s folder');
});

test('in a folder whose path has a space, an ignored draft keeps its starter’s path and a tracked file’s becomes the copy’s', async () => {
  const { top } = repo('pb ignored repo-');
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('open-field') }));
  const task = `Read ${top}/scratch/draft.md and fix ${top}/app/a.txt.`;
  assert.equal(await childsTask(task, place), `Read ${top}/scratch/draft.md and fix ${place.dir}/app/a.txt.`);
});

test('a path git doesn’t ignore becomes the copy’s: tracked, new, one to make, and the folder’s top itself', async () => {
  const { top } = repo();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('quiet-maple') }));
  const task = `In ${top}, fix ${top}/app/a.txt, read ${top}/app/new.txt and write ${top}/app/made.txt`;
  assert.equal(await childsTask(task, place), `In ${place.dir}, fix ${place.dir}/app/a.txt, read ${place.dir}/app/new.txt and write ${place.dir}/app/made.txt`);
});

test('a path ended by punctuation is read without it, and the punctuation stays where it was', async () => {
  const { top } = repo();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('still-pond') }));
  const task = `(${top}/scratch/draft.md), “${top}/scratch/draft.md”; \`${top}/app/a.txt\`: ${top}/scratch/draft.md. End ${top}/app/a.txt!`;
  assert.equal(
    await childsTask(task, place),
    `(${top}/scratch/draft.md), “${top}/scratch/draft.md”; \`${place.dir}/app/a.txt\`: ${top}/scratch/draft.md. End ${place.dir}/app/a.txt!`,
  );
});

test('a folder reached through a link keeps that spelling for an ignored path, and both spellings become the copy’s otherwise', async () => {
  const { top } = repo();
  const link = join(tempDir('pb-ignored-link-'), 'project');
  symlinkSync(top, link);
  const place = /** @type {any} */ (await openPlace({ folder: link, ...at('warm-cove') }));
  assert.equal(place.repos.length, 2, 'git’s top and the link’s');
  const real = place.repos.find((/** @type {string} */ r) => r !== link);
  const task = `Read ${link}/scratch/draft.md and ${real}/scratch/draft.md; fix ${link}/app/a.txt and ${real}/app/a.txt.`;
  assert.equal(
    await childsTask(task, place),
    `Read ${link}/scratch/draft.md and ${real}/scratch/draft.md; fix ${place.dir}/app/a.txt and ${place.dir}/app/a.txt.`,
  );
});

test('a kept path is matched whole, so a shorter spelling of the folder inside it doesn’t rewrite it', () => {
  const place = /** @type {any} */ ({ repos: ['/p/proj', '/q/p/proj'], dir: '/w/child' });
  assert.deepEqual(pathsIn('Read /q/p/proj/scratch/draft.md, /p/proj/a.txt and /elsewhere/x.', place), ['/q/p/proj/scratch/draft.md', '/p/proj/a.txt']);
  assert.equal(
    inPlace('Read /q/p/proj/scratch/draft.md and /p/proj/a.txt.', place, ['/q/p/proj/scratch/draft.md']),
    'Read /q/p/proj/scratch/draft.md and /w/child/a.txt.',
  );
});

test('a path in a repository nested in the folder, or spelled with “..”, isn’t asked about, and becomes the copy’s as before', async () => {
  const { top } = repo();
  run(top, 'init', '-q', 'clone');
  writeFileSync(join(top, 'clone', 'c.txt'), 'c\n');
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('calm-finch') }));
  assert.deepEqual(pathsIn(`${top}/app/../scratch/draft.md`, place), []);
  const task = `Read ${top}/clone/c.txt and ${top}/app/../scratch/draft.md.`;
  assert.equal(await childsTask(task, place), `Read ${place.dir}/clone/c.txt and ${place.dir}/app/../scratch/draft.md.`);
});

test('a kept starter’s path is for reading: its edits are still kept out of its starter’s folder', async () => {
  const { top } = repo();
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('early-tulip') }));
  const kept = `${top}/scratch/draft.md`;
  assert.equal(await childsTask(`Read ${kept}.`, place), `Read ${kept}.`);
  const denied = keepOut(place).map((rule) => rule.slice('Edit(/'.length, -'/**)'.length));
  assert.ok(
    denied.some((folder) => kept.startsWith(`${folder}/`)),
    `${kept} is under a folder its Edit rule denies: ${denied}`,
  );
});

test('with the copy inside its starter’s folder, the note names the kept paths, so a path into the copy isn’t called one for reading', () => {
  const place = /** @type {any} */ ({ repos: ['/p'], dir: '/p/data/wt/c' });
  const kept = ['/p/scratch/draft.md'];
  assert.equal(inPlace('Read /p/scratch/draft.md and fix /p/app/a.txt.', place, kept), 'Read /p/scratch/draft.md and fix /p/data/wt/c/app/a.txt.');
  assert.equal(
    keptNote(place, kept),
    ' Of the paths in your task, /p/scratch/draft.md is for reading, and anything you write goes to the same path under /p/data/wt/c.',
  );
});

test('the note names the first three kept paths and counts the rest', () => {
  const place = /** @type {any} */ ({ repos: ['/p'], dir: '/w/c' });
  assert.equal(
    keptNote(place, ['/p/a', '/p/b']),
    ' Of the paths in your task, /p/a and /p/b are for reading, and anything you write goes to the same path under /w/c.',
  );
  assert.equal(
    keptNote(place, ['/p/a', '/p/b', '/p/c', '/p/d', '/p/e']),
    ' Of the paths in your task, /p/a, /p/b, /p/c and 2 more that aren’t under /w/c are for reading, and anything you write goes to the same path under /w/c.',
  );
  assert.equal(keptNote(place, []), '');
});

test('a path through an ignored scratch folder that’s a link keeps its starter’s path, and asking still answers for the rest', async () => {
  const { top } = repo();
  const elsewhere = tempDir('pb-ignored-elsewhere-');
  writeFileSync(join(elsewhere, 'notes.md'), 'notes\n');
  writeFileSync(join(top, '.gitignore'), 'scratch/\n*.log\nlinked\n');
  symlinkSync(elsewhere, join(top, 'linked'));
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('bright-wren') }));
  const task = `Read ${top}/linked/notes.md and ${top}/scratch/draft.md; fix ${top}/app/a.txt.`;
  assert.equal(await childsTask(task, place), `Read ${top}/linked/notes.md and ${top}/scratch/draft.md; fix ${place.dir}/app/a.txt.`);
});

test('an ignored file the copy has anyway, as the settings Postbox copies in, becomes the copy’s; one it lacks stays its starter’s', async () => {
  const { top } = repo();
  writeFileSync(join(top, '.gitignore'), 'scratch/\n*.log\n.claude/\n');
  mkdirSync(join(top, '.claude', 'agents'), { recursive: true });
  writeFileSync(join(top, '.claude', 'settings.local.json'), '{}\n');
  writeFileSync(join(top, '.claude', 'agents', 'helper.md'), 'helper\n');
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('clear-brook') }));
  const task = `Check ${top}/.claude/settings.local.json and ${top}/.claude/agents/helper.md.`;
  assert.equal(await childsTask(task, place), `Check ${place.dir}/.claude/settings.local.json and ${top}/.claude/agents/helper.md.`);
});

test('a repository nested in an ignored folder isn’t in the copy because git ignores it, so its path stays its starter’s', async () => {
  const { top } = repo();
  run(top, 'init', '-q', 'scratch/clone');
  writeFileSync(join(top, 'scratch', 'clone', 'c.txt'), 'c\n');
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('deep-reed') }));
  const task = `Read ${top}/scratch/clone/c.txt.`;
  assert.equal(await childsTask(task, place), task);
});

test('an ignored draft whose name goes beyond ASCII keeps its starter’s path, as git names it unquoted', async () => {
  const { top } = repo();
  writeFileSync(join(top, 'scratch', '草稿.md'), 'draft\n');
  writeFileSync(join(top, 'scratch', 'café.md'), 'draft\n');
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('soft-moss') }));
  const task = `Read ${top}/scratch/café.md, ${top}/scratch/草稿.md and fix ${top}/app/a.txt.`;
  assert.equal(await childsTask(task, place), `Read ${top}/scratch/café.md, ${top}/scratch/草稿.md and fix ${place.dir}/app/a.txt.`);
});

test('a path inside a submodule becomes the copy’s, and the task’s other ignored paths are still each decided', async () => {
  const { top } = repo();
  run(top, 'init', '-q', '-b', 'main', 'sub');
  writeFileSync(join(top, 'sub', 'x.txt'), 'x\n');
  run(join(top, 'sub'), 'add', '-A');
  run(join(top, 'sub'), 'commit', '-q', '-m', 'sub');
  run(top, 'add', 'sub');
  run(top, 'commit', '-q', '-m', 'a submodule');
  const place = /** @type {any} */ (await openPlace({ folder: top, ...at('tall-fern') }));
  const task = `Read ${top}/sub/x.txt and ${top}/scratch/draft.md; fix ${top}/app/a.txt.`;
  assert.equal(await childsTask(task, place), `Read ${place.dir}/sub/x.txt and ${top}/scratch/draft.md; fix ${place.dir}/app/a.txt.`);
});
