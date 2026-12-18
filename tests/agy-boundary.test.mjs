// #319: an Antigravity agent in Postbox’s data folder inside a clone doesn’t load the clone’s own AGENTS.md. agy has
// no setting that bounds its walk for rules, so a turn puts a `.git` folder holding only HEAD in the data folder, which
// stops agy there (server/adapters/agy-boundary.mjs). git doesn’t take that folder for a repository, so neither does
// any check of Postbox’s that stands in for git (shared/git-repository.mjs): Auto’s routine git, the stash note,
// the plugin’s exclude file and the steering for Claude Code and Codex all read the clone, as git does. What git
// itself does with the marker is in tests/process/agy-boundary-git.test.mjs.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { boundAgyWalk, MARKER_HEAD } from '../server/adapters/agy-boundary.mjs';
import { excludeFile } from '../server/adapters/agy-plugin.mjs';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { codexSteeringArgs } from '../server/adapters/codex.mjs';
import { turnFacts } from '../server/adapters/guide.mjs';
import { checkoutSteering } from '../server/adapters/steering.mjs';
import { ownGitDir } from '../server/remote/host/agy-git-dir.mjs';
import { decideAgyTool } from '../server/remote/host/agy-hook.mjs';
import { holdsGit, isRepository } from '../shared/git-repository.mjs';
import { gitRepositoryAt } from './git-fixture.mjs';
import { fakeCtx } from './kiro-cli-fakes.mjs';
import { tempDir } from './temp-dirs.mjs';

/** A clone with a store in data/: a repository, its AGENTS.md, and an agent’s workspace in the data folder. */
function clone() {
  const root = tempDir('pb-agy-boundary-');
  const checkout = join(root, 'postbox');
  const data = join(checkout, 'data');
  const ws = join(data, 'workspaces', 'gem');
  mkdirSync(ws, { recursive: true });
  gitRepositoryAt(checkout);
  writeFileSync(join(checkout, 'AGENTS.md'), '# Working on Postbox\n');
  writeFileSync(join(checkout, 'package.json'), '{ "name": "postbox" }\n');
  return { root, checkout, data, ws };
}

/** The marker by hand, as a turn leaves it. @param {string} dir */
function markerAt(dir) {
  mkdirSync(join(dir, '.git'), { recursive: true });
  writeFileSync(join(dir, '.git', 'HEAD'), MARKER_HEAD);
}

test('#319 a .git holding only HEAD, or nothing, isn’t a repository; one with objects, refs and HEAD is', () => {
  const { root, checkout, data } = clone();
  markerAt(data);
  assert.equal(isRepository(join(data, '.git')), false, 'the marker');
  assert.equal(holdsGit(data), false);
  mkdirSync(join(root, 'empty', '.git'), { recursive: true });
  assert.equal(holdsGit(join(root, 'empty')), false, 'an empty .git');
  assert.equal(isRepository(join(checkout, '.git')), true, 'the control: a repository’s folder');
  assert.equal(holdsGit(checkout), true);
  // A HEAD git refuses makes no repository, whatever else is there.
  writeFileSync(join(checkout, '.git', 'HEAD'), 'not a ref\n');
  assert.equal(holdsGit(checkout), false);
  // A linked worktree’s .git file: git stops there, whatever it names.
  mkdirSync(join(root, 'wt'));
  writeFileSync(join(root, 'wt', '.git'), 'gitdir: /somewhere/.git/worktrees/wt\n');
  assert.equal(holdsGit(join(root, 'wt')), true);
  assert.equal(holdsGit(join(root, 'none')), false);
});

test('#319 a turn’s marker goes in the data folder inside a clone, once, and nowhere else', async () => {
  const { root, data, ws } = clone();
  assert.equal(await boundAgyWalk(ws, data), true);
  assert.deepEqual(readdirSync(join(data, '.git')), ['HEAD']);
  assert.equal(readFileSync(join(data, '.git', 'HEAD'), 'utf8'), MARKER_HEAD);
  assert.equal(await boundAgyWalk(ws, data), true, 'again: it’s there');
  assert.deepEqual(readdirSync(join(data, '.git')), ['HEAD']);
  // A data folder in no checkout, as ~/.postbox is, or a folder outside the data folder: nothing is written.
  const home = join(root, 'home-postbox');
  mkdirSync(join(home, 'workspaces', 'gem'), { recursive: true });
  assert.equal(await boundAgyWalk(join(home, 'workspaces', 'gem'), home), false);
  assert.throws(() => lstatSync(join(home, '.git')));
  const { data: data2, checkout: checkout2 } = clone();
  assert.equal(await boundAgyWalk(join(checkout2, 'server'), data2), false, 'a project at the checkout keeps its AGENTS.md');
  assert.throws(() => lstatSync(join(data2, '.git')));
});

test('#319 a .git already in the data folder is left as it is: a repository, a file or a link', async () => {
  const { root, data, ws } = clone();
  gitRepositoryAt(data);
  writeFileSync(join(data, '.git', 'HEAD'), 'ref: refs/heads/mine\n');
  assert.equal(await boundAgyWalk(ws, data), true, 'a repository stops agy already');
  assert.equal(readFileSync(join(data, '.git', 'HEAD'), 'utf8'), 'ref: refs/heads/mine\n');
  const c2 = clone();
  writeFileSync(join(c2.data, '.git'), 'gitdir: /elsewhere\n');
  assert.equal(await boundAgyWalk(c2.ws, c2.data), false);
  assert.equal(readFileSync(join(c2.data, '.git'), 'utf8'), 'gitdir: /elsewhere\n');
  const c3 = clone();
  mkdirSync(join(root, 'target'));
  symlinkSync(join(root, 'target'), join(c3.data, '.git'));
  assert.equal(await boundAgyWalk(c3.ws, c3.data), false);
  assert.deepEqual(readdirSync(join(root, 'target')), [], 'nothing written through the link');
});

test('#319 a data folder Postbox can’t write to fails the marker, which the turn goes on without', async (t) => {
  if (process.getuid?.() === 0) return t.skip('root writes anywhere');
  const { data, ws } = clone();
  chmodSync(data, 0o555);
  t.after(() => chmodSync(data, 0o755));
  await assert.rejects(boundAgyWalk(ws, data), { code: 'EACCES' });
});

test('#319 Auto: routine git asks in a folder with the marker, and runs in a repository’s folder', () => {
  const { root, data, checkout } = clone();
  markerAt(data);
  mkdirSync(join(root, 'home'));
  const git = (/** @type {string} */ cwd) =>
    decideAgyTool({ toolCall: { name: 'run_command', args: { CommandLine: 'git status' } } }, { mode: 'auto', folders: [cwd], cwd, home: join(root, 'home') })
      .decision;
  // git there reads the clone’s config, above the folder, which the agent’s own .git check can’t vouch for.
  assert.equal(ownGitDir(data), false);
  assert.equal(git(data), 'ask');
  assert.equal(ownGitDir(checkout), true, 'the control');
  assert.equal(git(checkout), 'allow');
});

test('#319 the stash note, the plugin’s exclude file and the steering read the clone past the marker, as git does', async () => {
  const { root, checkout, data, ws } = clone();
  markerAt(data);
  const facts = (folder) =>
    turnFacts({
      persona: { handle: 'gem', backend: 'antigravity-cli', tools: ['shell'] },
      handles: ['gem', 'critic'],
      room: [{ handle: 'critic' }],
      project: { folder },
    });
  assert.match(facts(ws), /share one `git stash`/, 'the workspace is in the clone’s repository');
  assert.equal(await excludeFile(ws), join(checkout, '.git', 'info', 'exclude'));
  assert.ok(checkoutSteering(ws, data).includes(join(checkout, 'AGENTS.md')), 'Claude Code’s excludes still name the clone’s');
  assert.deepEqual(codexSteeringArgs(ws, data).slice(0, 1), ['-c'], 'Codex still stops at the data folder');
  // A marker with no repository above it is no repository either.
  const lone = join(root, 'lone');
  markerAt(lone);
  assert.doesNotMatch(facts(lone), /git stash/);
  assert.equal(await excludeFile(lone), null);
});

/** An agy that ends each turn at once, recording where it ran. */
function quietAgy(seen) {
  return (_bin, _args, opts) => {
    seen.push({ cwd: opts.cwd });
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true });
    setImmediate(() => {
      child.stdout.end();
      child.stderr.end();
      setImmediate(() => child.emit('close', 0));
    });
    return child;
  };
}

test('#319 an Antigravity turn from a persona with no folder, in a clone’s data folder, runs below the marker', async () => {
  const { root, data } = clone();
  const seen = [];
  const adapter = new AntigravityCliAdapter({
    workRoot: join(data, 'workspaces'),
    settingsFile: join(root, 'settings.json'),
    spawnImpl: /** @type {any} */ (quietAgy(seen)),
    env: {},
  });
  await adapter.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).catch(() => null);
  assert.ok(seen.length > 0, 'agy ran');
  assert.ok(seen[0].cwd.startsWith(join(data, 'workspaces')), seen[0].cwd);
  assert.equal(readFileSync(join(data, '.git', 'HEAD'), 'utf8'), MARKER_HEAD, 'agy’s walk stops at the data folder');
  // One whose data folder is in no checkout gets none.
  const home = join(root, 'home-postbox');
  const elsewhere = new AntigravityCliAdapter({
    workRoot: join(home, 'workspaces'),
    settingsFile: join(root, 'settings2.json'),
    spawnImpl: /** @type {any} */ (quietAgy(seen)),
    env: {},
  });
  await elsewhere.deliver({}, { kind: 'user', text: 'hi' }, fakeCtx()).catch(() => null);
  assert.equal(seen.length, 2, 'agy ran');
  assert.throws(() => lstatSync(join(home, '.git')));
});
