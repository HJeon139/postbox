// Git’s checks of a bundle that comes from another computer (#2592; designs/architecture/child-sessions.md, “On another
// computer”, the security rules): a git that makes them, a fetch whose checks no config weakens, and a bundle that holds
// just the ref Postbox named. Moved out of child-bundle.mjs.

import { pinned, refusesBadBundle } from './bundle-selftest.mjs';
import { gitsReason } from './worktree-state.mjs';

/** @typedef {import('./child-place.mjs').Git} Git */

/**
 * Bundling, fetching or checking out a project’s whole history takes as long as copying it, and the first move of a large
 * one can take far longer than a worktree’s WHOLE_TIMEOUT_MS: an hour, to stop only a git that hangs.
 */
export const HISTORY_TIMEOUT_MS = 60 * 60_000;
const WHOLE = { timeoutMs: HISTORY_TIMEOUT_MS };
const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** Runs git, and throws with git’s reason when it refuses. @param {Git} git @param {string} cwd @param {string[]} args @param {object} [o] */
async function must(git, cwd, args, o) {
  const r = await git(cwd, args, o);
  if (r.code !== 0) throw new Error(gitsReason(r));
  return r.stdout.trim();
}

/**
 * `git` with no config but the repository’s own, for every command in a worktree that holds what came from another
 * computer (the design’s third security rule): no filter, editor or other command a person’s or the system’s config
 * names runs there, and runGit turns off those the repository names (git-run.mjs). @param {Git} git @returns {Git}
 */
export const ownConfigOnly = (git) => (cwd, args, o) => git(cwd, args, { ...o, env: { ...o?.env, ...OWN_CONFIG_ONLY } });

/** The checks every fetch from a bundle runs with, on its command line, and hooks off. */
const CHECKS = ['-c', 'transfer.fsckObjects=true', '-c', 'fetch.fsckObjects=true', '-c', 'core.hooksPath=/dev/null'];

/** Git with no config but the repository’s own: not the system’s, nor the person’s global one. */
export const OWN_CONFIG_ONLY = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };

/**
 * Git’s checks of every object a fetch brings, whatever config says (the design’s third security rule): its
 * `fetch.fsckObjects` and `transfer.fsckObjects` on the command line, which win over any file, and each check the
 * repository’s config relaxes or skips, under `fetch.fsck.` or `fsck.`, set back to an error, a skip list to none. Git
 * runs with no system or global config (OWN_CONFIG_ONLY), and with hooks off, as every command Postbox runs is
 * (git-run.mjs). @param {Git} git @param {string} repo @returns {Promise<string[]>}
 */
async function checksOn(git, repo) {
  const set = await git(repo, ['config', '--name-only', '--get-regexp', '^(fetch\\.)?fsck\\.'], { env: OWN_CONFIG_ONLY });
  const names = set.code === 0 ? [...new Set(set.stdout.split('\n').filter(Boolean))] : [];
  const back = names.flatMap((n) => ['-c', `${n}=${n.toLowerCase().endsWith('.skiplist') ? '/dev/null' : 'error'}`]);
  return [...CHECKS, ...back];
}

/** The first git that checks every object a fetch from a bundle brings (2.46), under its `fetch.fsck.` settings (2.48). */
export const GIT_FLOOR = [2, 48];

/**
 * Throws unless git here checks what a bundle brings (GIT_FLOOR; the design’s third security rule), saying what to
 * install. Asked of both ends as a child starts, and again before any fetch. @param {Git} git @param {string} cwd
 */
export async function gitFloor(git, cwd) {
  const said = (await must(git, cwd, ['version'])).match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  const [major = 0, minor = 0] = said ? [Number(said[1]), Number(said[2])] : [];
  if (major > GIT_FLOOR[0] || (major === GIT_FLOOR[0] && minor >= GIT_FLOOR[1])) return;
  const which = said ? `git ${said[0]}` : 'This git';
  throw new Error(
    `${which} is older than ${GIT_FLOOR.join('.')}, which checks what a bundle from another computer brings: install git ${GIT_FLOOR.join('.')} or newer on that computer`,
  );
}

/**
 * Checks a bundle that came from another computer, and fetches its one ref into `repo` as `to`. It must hold just `ref`,
 * at `at` when that’s given. @param {{ repo: string, bundle: string, ref: string, to: string, at?: string, git: Git }} o
 * @returns {Promise<string>}  the commit it fetched
 */
export async function fetchBundle({ repo, bundle, ref, to, at, git: asked }) {
  // One git program for every step, found once, and checked once to refuse what it should (bundle-selftest.mjs).
  const git = await pinned(asked);
  await gitFloor(git, repo);
  await refusesBadBundle(git, (into, file, name) =>
    git(into, [...CHECKS, 'fetch', '--no-tags', '--no-write-fetch-head', file, `${name}:${name}`], { env: OWN_CONFIG_ONLY }),
  );
  await must(git, repo, ['bundle', 'verify', '--quiet', bundle], WHOLE);
  const heads = (await must(git, repo, ['bundle', 'list-heads', bundle])).split('\n').filter(Boolean);
  const [commit = '', named = ''] = (heads[0] ?? '').split(' ');
  if (heads.length !== 1 || named !== ref || !COMMIT_RE.test(commit) || (at && commit !== at))
    throw new Error('the bundle that came holds something other than the branch Postbox asked for');
  await must(git, repo, [...(await checksOn(git, repo)), 'fetch', '--no-tags', '--no-write-fetch-head', bundle, `${ref}:${to}`], {
    ...WHOLE,
    env: OWN_CONFIG_ONLY,
  });
  return commit;
}
