// #319 against real git: the `.git` folder holding only HEAD that an Antigravity turn puts in a clone’s data folder
// (server/adapters/agy-boundary.mjs) is no repository to git, which walks past it to the clone, and Postbox’s checks
// that stand in for git (shared/git-repository.mjs) agree with git on it, on an empty .git, on a repository and on a
// linked worktree. The unit tests can’t start processes (tests/guard.mjs); tests/agy-boundary.test.mjs has the rest.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, realpath, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { boundAgyWalk } from '../../server/adapters/agy-boundary.mjs';
import { excludeFile } from '../../server/adapters/agy-plugin.mjs';
import { ownGitDir } from '../../server/remote/host/agy-git-dir.mjs';
import { holdsGit } from '../../shared/git-repository.mjs';
import { git, home, project } from './agent-worktree-fixture.mjs';

/** The top of the repository git finds from cwd, or null where git finds none. @param {string} cwd */
function gitTop(cwd) {
  try {
    return execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd, stdio: 'pipe', env: { ...process.env, GIT_CEILING_DIRECTORIES: home } })
      .toString()
      .trim();
  } catch {
    return null;
  }
}

/** A clone: a repository with one commit, a package.json naming Postbox, and an agent’s workspace in its data/. */
async function clone(name) {
  const { project: p } = await project(name);
  const checkout = await realpath(p.folder);
  await writeFile(join(checkout, 'package.json'), '{ "name": "postbox" }\n');
  const data = join(checkout, 'data');
  const ws = join(data, 'workspaces', 'gem');
  await mkdir(ws, { recursive: true });
  return { checkout, data, ws };
}

test('#319 git walks past the marker to the clone, and Postbox’s checks agree with git', async () => {
  const { checkout, data, ws } = await clone('marker');
  assert.equal(await boundAgyWalk(ws, data), true);
  assert.equal(gitTop(ws), checkout, 'git in the workspace still reads the clone');
  assert.equal(gitTop(data), checkout);
  assert.equal(holdsGit(data), false);
  assert.equal(ownGitDir(data), false, 'Auto asks: git there reads the clone’s config');
  assert.equal(await excludeFile(ws), join(checkout, '.git', 'info', 'exclude'));
  // The control: a repository of git’s own making, which git and every check take as one.
  assert.equal(holdsGit(checkout), true);
  assert.equal(ownGitDir(checkout), true);
});

test('#319 an empty .git, a repository and a linked worktree: holdsGit says what git says', async () => {
  const { checkout } = await clone('kinds');
  const empty = join(checkout, 'empty');
  await mkdir(join(empty, '.git'), { recursive: true });
  assert.equal(gitTop(empty), checkout);
  assert.equal(holdsGit(empty), false);
  const inner = join(checkout, 'inner');
  await mkdir(inner);
  git(inner, ['init', '-q']);
  assert.equal(gitTop(inner), inner);
  assert.equal(holdsGit(inner), true);
  const wt = join(await realpath(home), 'kinds-wt');
  git(checkout, ['worktree', 'add', '-q', wt]);
  assert.equal(gitTop(wt), wt);
  assert.equal(holdsGit(wt), true);
  assert.equal(ownGitDir(wt, [wt]), true, 'a worktree outside the repository it names');
});
