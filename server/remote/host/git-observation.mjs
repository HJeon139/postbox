// Read the same commit state on the laptop and on an authenticated host (#718).

import { isAbsolute } from 'node:path';
import { OBJECT_ID } from '../../../shared/remote-protocol-observation.mjs';

const WHOLE_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** @typedef {{ pushed: boolean|null, left?: boolean, worktree?: string }} CommitState */

/** Ask Git for the top folder of this checkout. @param {typeof import('./git-run.mjs').runGit} git @param {string} cwd */
export async function gitWorktree(git, cwd) {
  const r = await git(cwd, ['rev-parse', '--show-toplevel'], { timeoutMs: 1500 });
  const root = r.stdout.replace(/\n$/, '');
  return r.code === 0 && isAbsolute(root) ? root : null;
}

/** @param {typeof import('./git-run.mjs').runGit} git @param {string} worktree @param {string} sha @returns {Promise<CommitState>} */
export async function observeCommit(git, worktree, sha) {
  const unknown = { pushed: null, worktree };
  if (!OBJECT_ID.test(sha)) return unknown;
  // A partial clone must not contact its promisor or write objects just to answer a Work read.
  const opts = { env: { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' }, timeoutMs: 2000 };
  // A short ID could also be a branch’s name, so it’s made whole first. Git takes a whole one as nothing else.
  const id = WHOLE_ID.test(sha) ? null : await git(worktree, ['rev-parse', '--verify', '--quiet', `${sha}^{commit}`], opts);
  if (id && id.code !== 0) return unknown;
  const commit = id ? id.stdout.trim() : sha;
  if (!WHOLE_ID.test(commit) || !commit.startsWith(sha)) return unknown;
  const refs = await git(
    worktree,
    ['branch', '-a', `--contains=${commit}`, '--no-color', '--no-column', '--sort=refname', '--format=%(objectname) %(refname)'],
    opts,
  );
  if (refs.code !== 0) return unknown;
  const held = refs.stdout.split('\n').filter(Boolean);
  // `branch --contains` names main and origin/main for a commit whose parent is gone, and exits 0 (#2852). So a commit
  // it calls pushed is walked to the remote tips it named: the walk fails on a missing parent, and lists nothing for a
  // commit a tip holds, though its branch is deleted meanwhile. One line at most, so a long history never outgrows
  // git’s output, and `--` so a file named like the ID isn’t taken for it.
  // A ref field, not anywhere in the line: a detached HEAD’s description can hold the words refs/remotes/.
  const tips = held
    .map((line) => line.split(' '))
    .filter(([, ref]) => ref?.startsWith('refs/remotes/'))
    .map(([tip]) => tip);
  const walk = tips.length ? await git(worktree, ['rev-list', '--max-count=1', commit, '--not', ...tips, '--'], opts) : null;
  if (walk && walk.code !== 0) return unknown;
  const pushed = tips.length > 0 && !walk?.stdout.trim();
  // Left a branch only when no ref holds it: a pushed commit whose local branch was deleted is still on its remote one.
  return { pushed, worktree, ...(held.length ? {} : { left: true }) };
}

/** How many commits one batch of `observeCommits` names on git’s command line. */
const BATCH = 500;

/**
 * By checkout, the commits whose history git couldn’t walk (#2852): each fails a batch’s walks, so it’s left out of the
 * next batch and asked alone, and the rest still read in one batch. One that reads again, its parent back, leaves it.
 * @type {Map<string, Set<string>>}
 */
const unwalkable = new Map();

/**
 * Many commits’ states in one checkout, with three git reads a batch whose walks succeed rather than one or two a commit, so a Work read
 * doesn’t grow by a process per recorded commit. Git’s answer is the same as `observeCommit`’s: pushed when a remote
 * branch holds it, left when no branch nor a detached head does, unknown when its object isn’t there. A short ID, a
 * commit of a batch whose read failed, or one git couldn’t walk before, is asked alone.
 * @param {typeof import('./git-run.mjs').runGit} git @param {string} worktree @param {string[]} shas
 * @returns {Promise<Map<string, CommitState>>}
 */
export async function observeCommits(git, worktree, shas) {
  /** @type {Map<string, CommitState>} */ const states = new Map();
  const skip = unwalkable.get(worktree) ?? new Set();
  const whole = [...new Set(shas.filter((sha) => WHOLE_ID.test(sha) && !skip.has(sha)))];
  const opts = { env: { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '' }, timeoutMs: 10_000 };
  for (let i = 0; i < whole.length; i += BATCH) {
    const batch = whole.slice(i, i + BATCH);
    const list = async (/** @type {string[]} */ args) => {
      const r = await git(worktree, ['rev-list', ...args], opts);
      return r.code === 0 ? new Set(r.stdout.split('\n')) : null;
    };
    const found = await list(['--ignore-missing', '--no-walk', ...batch]);
    if (!found) continue;
    for (const sha of batch) if (!found.has(sha)) states.set(sha, { pushed: null, worktree });
    const there = batch.filter((sha) => found.has(sha));
    if (!there.length) continue;
    // Only commits found, and without --ignore-missing: one gone since fails the batch rather than reading as pushed.
    const [unpushed, unheld] = await Promise.all([list([...there, '--not', '--remotes']), list([...there, '--not', '--branches', '--remotes', 'HEAD'])]);
    if (!unpushed || !unheld) continue;
    for (const sha of there) states.set(sha, { pushed: !unpushed.has(sha), worktree, ...(unheld.has(sha) ? { left: true } : {}) });
  }
  for (const sha of shas) {
    if (states.has(sha)) continue;
    const state = await observeCommit(git, worktree, sha);
    states.set(sha, state);
    if (!WHOLE_ID.test(sha)) continue;
    if (state.pushed === null) skip.add(sha);
    else skip.delete(sha);
  }
  if (skip.size) unwalkable.set(worktree, skip);
  else unwalkable.delete(worktree);
  return states;
}
