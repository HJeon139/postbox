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
  // A walk, not `branch --contains`: that names branches for a commit whose parent is gone, so it read as pushed (#2852).
  // The walk fails then, and the commit is unknown. A commit on a remote is the only one the first walk lists nothing for.
  const outside = async (/** @type {string[]} */ args) => {
    const r = await git(worktree, ['rev-list', ...args], opts);
    return r.code === 0 ? r.stdout.split('\n').includes(commit) : null;
  };
  const unpushed = await outside([commit, '--not', '--remotes']);
  if (unpushed === null) return unknown;
  if (!unpushed) return { pushed: true, worktree };
  // Left a branch only when no branch nor a detached head holds it, as `branch -a --contains` read it. An unborn HEAD
  // holds nothing, and --ignore-missing skips it rather than fail; a missing parent still fails the walk.
  const left = await outside(['--ignore-missing', commit, '--not', '--branches', '--remotes', 'HEAD']);
  if (left === null) return unknown;
  return { pushed: false, worktree, ...(left ? { left: true } : {}) };
}

/**
 * Which found commits a remote holds, once a batch’s walks fail, as a commit whose history git can’t walk fails them
 * (#2852). A walk that fails is split in halves until that commit is alone, and it’s unknown: a few reads for one such
 * commit in a batch, on every Work read, rather than one a commit.
 * @param {(args: string[]) => Promise<Set<string>|null>} list @param {string} worktree @param {string[]} there
 * @param {Map<string, CommitState>} states each one on a remote, or unknown @param {string[]} unpushed the rest
 */
async function walkHalves(list, worktree, there, states, unpushed) {
  const outside = await list([...there, '--not', '--remotes']);
  if (outside) {
    for (const sha of there) {
      if (outside.has(sha)) unpushed.push(sha);
      else states.set(sha, { pushed: true, worktree });
    }
  } else if (there.length === 1) states.set(there[0], { pushed: null, worktree });
  else {
    const half = Math.ceil(there.length / 2);
    await walkHalves(list, worktree, there.slice(0, half), states, unpushed);
    await walkHalves(list, worktree, there.slice(half), states, unpushed);
  }
}

/** How many commits one batch of `observeCommits` names on git’s command line. */
const BATCH = 500;

/**
 * Many commits’ states in one checkout, with at most three git reads a batch rather than one or two a commit, so a Work read
 * doesn’t grow by a process per recorded commit. Git’s answer is the same as `observeCommit`’s: pushed when a remote
 * branch holds it, left when no branch nor a detached head does, unknown when its object or its history isn’t there. A
 * short ID, or a commit of a batch whose first read failed, is asked alone.
 * @param {typeof import('./git-run.mjs').runGit} git @param {string} worktree @param {string[]} shas
 * @returns {Promise<Map<string, CommitState>>}
 */
export async function observeCommits(git, worktree, shas) {
  /** @type {Map<string, CommitState>} */ const states = new Map();
  const whole = [...new Set(shas.filter((sha) => WHOLE_ID.test(sha)))];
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
    if (!unpushed || !unheld) {
      /** @type {string[]} */ const walked = [];
      await walkHalves(list, worktree, there, states, walked);
      const held = walked.length ? await list(['--ignore-missing', ...walked, '--not', '--branches', '--remotes', 'HEAD']) : null;
      if (held) for (const sha of walked) states.set(sha, { pushed: false, worktree, ...(held.has(sha) ? { left: true } : {}) });
      continue;
    }
    for (const sha of there) states.set(sha, { pushed: !unpushed.has(sha), worktree, ...(unheld.has(sha) ? { left: true } : {}) });
  }
  for (const sha of shas) if (!states.has(sha)) states.set(sha, await observeCommit(git, worktree, sha));
  return states;
}
