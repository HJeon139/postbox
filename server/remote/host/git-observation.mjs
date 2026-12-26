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
  const refs = await git(worktree, ['branch', '-a', `--contains=${commit}`, '--no-color', '--no-column', '--sort=refname', '--format=%(refname)'], opts);
  if (refs.code !== 0) return unknown;
  const names = refs.stdout.split('\n').filter(Boolean);
  const pushed = names.some((ref) => ref.startsWith('refs/remotes/'));
  // Left a branch only when no ref holds it: a pushed commit whose local branch was deleted is still on its remote one.
  return { pushed, worktree, ...(names.length ? {} : { left: true }) };
}
