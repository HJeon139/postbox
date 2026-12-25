// Git’s checks of a bundle that comes from another computer (#2592; designs/architecture/child-sessions.md, “On another
// computer”, the security rules): a git that makes them, a fetch whose checks no config weakens, and a bundle that holds
// just the ref Postbox named.

import { inQuarantine, QUARANTINED } from './bundle-quarantine.mjs';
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
export const ownConfigOnly = (git) => (cwd, args, o) => git(cwd, args, { ...o, foreign: true });

/** The checks every fetch from a bundle runs with, on its command line, and hooks off. */
const CHECKS = ['-c', 'transfer.fsckObjects=true', '-c', 'fetch.fsckObjects=true', '-c', 'core.hooksPath=/dev/null'];

/**
 * Git’s checks of every object a fetch brings, whatever config says (the design’s third security rule): its
 * `fetch.fsckObjects` and `transfer.fsckObjects` on the command line, which win over any file, and each check the
 * repository’s config relaxes or skips, under `fetch.fsck.` or `fsck.`, set back to an error, a skip list to none. Git
 * runs with no system or global config (`foreign`, git-run.mjs), and with hooks off, as every command Postbox runs is
 * (git-run.mjs). @param {Git} git @param {string} repo @returns {Promise<string[]>}
 */
async function checksOn(git, repo) {
  const set = await git(repo, ['config', '--name-only', '--get-regexp', '^(fetch\\.)?fsck\\.'], { foreign: true });
  const names = set.code === 0 ? [...new Set(set.stdout.split('\n').filter(Boolean))] : [];
  // In a quarantine, whose config only Postbox writes, there are none to set back: kept for any repository it’s given.
  const back = names.flatMap((n) => ['-c', `${n}=${n.toLowerCase().endsWith('.skiplist') ? '/dev/null' : 'error'}`]);
  return [...CHECKS, ...back];
}

/** The first git that checks every object a fetch from a bundle brings (2.46), under its `fetch.fsck.` settings (2.48). */
export const GIT_FLOOR = [2, 48];

/** The version in what `git --version` printed, such as “2.43.0”, and nothing else of it, or null. @param {string | null | undefined} said */
export const gitVersionIn = (said) => /\d+\.\d+(?:\.\d+)?/.exec(String(said ?? ''))?.[0] ?? null;

/** Whether a git version, such as “2.43.0”, is at least GIT_FLOOR. @param {string} version */
export function meetsGitFloor(version) {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  return major > GIT_FLOOR[0] || (major === GIT_FLOOR[0] && minor >= GIT_FLOOR[1]);
}

/**
 * Throws unless git here checks what a bundle brings (GIT_FLOOR; the design’s third security rule), saying what to
 * install. Asked of both ends as a child starts, and again before any fetch. @param {Git} git @param {string} cwd
 */
export async function gitFloor(git, cwd) {
  const said = (await must(git, cwd, ['version'])).match(/(\d+)\.(\d+)(?:\.(\d+))?/);
  if (said && meetsGitFloor(said[0])) return;
  const which = said ? `git ${said[0]}` : 'This git';
  throw new Error(
    `${which} is older than ${GIT_FLOOR.join('.')}, which checks what a bundle from another computer brings: install git ${GIT_FLOOR.join('.')} or newer on that computer`,
  );
}

/**
 * Checks a bundle that came from another computer, and fetches its one ref into `repo` as `to`. It must hold just `ref`,
 * at `at` when that’s given. It’s fetched into a quarantine first (inQuarantine): `repo`’s own config is never read for
 * it. `cache`: `repo` is a cache Postbox made, which never lends objects from elsewhere.
 * @param {{ repo: string, bundle: string, ref: string, to: string, at?: string, cache?: boolean, git: Git }} o
 * @returns {Promise<string>}  the commit it fetched
 */
export async function fetchBundle({ repo, bundle, ref, to, at, cache = false, git: asked }) {
  // One git program for every step, found once, and checked once to refuse what it should (bundle-selftest.mjs).
  const git = await pinned(asked);
  await gitFloor(git, repo);
  await refusesBadBundle(git, (into, file, name) =>
    git(into, [...CHECKS, 'fetch', '--no-tags', '--no-write-fetch-head', file, `${name}:${name}`], { foreign: true }),
  );
  // What `to` holds now, or nothing: it’s set at the end only if nothing moved it while git checked the bundle.
  const was = (await git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', to], { foreign: true })).stdout.trim();
  return inQuarantine(git, repo, cache, async (q) => {
    await must(git, q, ['bundle', 'verify', '--quiet', bundle], { ...WHOLE, foreign: true });
    const heads = (await must(git, q, ['bundle', 'list-heads', bundle], { foreign: true })).split('\n').filter(Boolean);
    const [commit = '', named = ''] = (heads[0] ?? '').split(' ');
    if (heads.length !== 1 || named !== ref || !COMMIT_RE.test(commit) || (at && commit !== at))
      throw new Error('the bundle that came holds something other than the branch Postbox asked for');
    // Every object in a pack, so moving it in is moving files, never writing objects one by one.
    // Without it the same objects still arrive, as loose ones, which moveObjects moves too: this keeps the move to a few files.
    const packed = ['-c', 'fetch.unpackLimit=1', '-c', 'transfer.unpackLimit=1'];
    await must(git, q, [...(await checksOn(git, q)), ...packed, 'fetch', '--no-tags', '--no-write-fetch-head', bundle, `${ref}:${QUARANTINED}`], {
      ...WHOLE,
      foreign: true,
    });
    if ((await must(git, q, ['rev-parse', '--verify', '--end-of-options', QUARANTINED], { foreign: true })) !== commit)
      throw new Error('the bundle that came holds something other than the branch Postbox asked for');
    return commit;
  }).then(async ({ value: commit }) => {
    // `foreign` here matters less than it looks: the hook update-ref would run is off for every git call (git-run.mjs).
    await must(git, repo, ['update-ref', '--end-of-options', to, commit, was], { foreign: true });
    return commit;
  });
}
