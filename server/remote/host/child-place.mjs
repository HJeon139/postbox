// A child agent’s own git worktree (#1614; designs/architecture/child-sessions.md, “Its files”): made from a snapshot of
// its parent’s folder, so it sees what the parent sees, uncommitted work included, and closed with the child: what it
// left is committed to its branch, which stays only if it holds a change. Every git command runs as the agents’ other
// worktrees’ do, with the repository’s hooks and filters off (git-run.mjs). It runs where the agents do: here, or in a
// host’s daemon.

import { lstat, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { CACHES, NAMED_FILES } from '../../../shared/remote-protocol-place.mjs';
import { copyIndex } from './agent-index-copy.mjs';
import { ownConfigOnly } from './bundle-checks.mjs';
import { keepIgnored } from './child-keep.mjs';
import { withoutSetups } from './child-setups.mjs';
import { gitTimeoutFor, runGit } from './git-run.mjs';
import { readSettings, writeSettings } from './local-settings.mjs';
import { inRepoQueue } from './repo-queue.mjs';
import { exists, gitsReason, mustEach, removeWorktree } from './worktree-state.mjs';

/** @typedef {import('../../adapters/agent-worktree.mjs').Git} Git */
/**
 * @typedef {{ folder: string, dir: string, repo: string, branch: string, base: string, repos: string[], without?: string[], noSetups?: boolean }} Place
 *   folder: where the child works, in its worktree; dir: the worktree’s top; repo: the repository’s, of the parent;
 *   base: the snapshot’s commit, which its branch started at; repos: the repository’s top as git says it, and as the
 *   parent’s folder is written, which a link in its path makes another; without: the repositories nested in the parent’s
 *   folder that its copy doesn’t have, the first NAMED_FILES of them
 */

/** git as Postbox runs it (git-run.mjs). @type {Git} */
const defaultGit = (cwd, args, o) => runGit(cwd, args, { ...gitTimeoutFor(args), ...o });

/** Whose commits these are: Postbox’s, since neither the person nor the agent made them. */
const IDENTITY = Object.freeze({
  GIT_AUTHOR_NAME: 'Postbox',
  GIT_AUTHOR_EMAIL: 'postbox@postbox.invalid',
  GIT_COMMITTER_NAME: 'Postbox',
  GIT_COMMITTER_EMAIL: 'postbox@postbox.invalid',
});

/** Runs git, and throws with git’s reason when it refuses. @param {Git} git @param {string} cwd @param {string[]} args @param {object} [o] */
async function must(git, cwd, args, o) {
  const r = await git(cwd, args, o);
  if (r.code !== 0) throw new Error(gitsReason(r));
  return r.stdout.trim();
}

/**
 * The new folders in a repository that are repositories of their own, such as a clone in a scratch folder. Git lists each as
 * a folder, and every other new file by its name. @param {Git} git @param {string} repo @returns {Promise<string[]>}
 */
async function nestedIn(git, repo) {
  /** @type {string[]} */
  const nested = [];
  await mustEach(git, repo, ['ls-files', '--others', '--exclude-standard', '-z'], (path) => path.endsWith('/') && nested.push(path));
  return nested;
}

/**
 * The queue a repository’s branch changes wait in (repo-queue.mjs): its common git dir, where its branches and their
 * reflogs are. Each linked worktree of it has a top of its own, so keying by the top let children of agents in two
 * worktrees race (#2513). The top, where git can’t say. @param {Git} git @param {string} repo @returns {Promise<string>}
 */
async function queueOf(git, repo) {
  const common = await git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
  return (common.code === 0 && common.stdout.trim()) || repo;
}

/**
 * A commit of everything in a folder’s repository as it is now: committed, staged, changed and new, not what git
 * ignores, nor the repositories nested in it: git can’t add one that has no commit, and adds only a pointer to any other
 * (#2405). It’s built on a copy of the index, so the folder, its index and its stash don’t change.
 * @param {Git} git @param {string} repo @param {string[]} nested @returns {Promise<string>}
 */
async function snapshot(git, repo, nested) {
  const dir = await mkdtemp(join(tmpdir(), 'postbox-child-'));
  try {
    const index = join(dir, 'index');
    const own = resolve(repo, await must(git, repo, ['rev-parse', '--git-path', 'index']));
    if (!(await copyIndex(own, index))) throw new Error('its index isn’t a file Postbox can copy');
    const kept = nested.map((path) => `:(top,exclude,literal)${path}`);
    await must(git, repo, ['add', '-A', '--', ':(top)', ...kept], { index });
    const tree = await must(git, repo, ['write-tree'], { index });
    return await must(git, repo, ['commit-tree', tree, '-p', 'HEAD', '-m', 'What its parent’s folder held'], { env: IDENTITY });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * A snapshot of what `folder` holds now, and where it is in its repository. Null where there’s none to take: a folder that
 * isn’t in a git repository, or is in one with no commit yet.
 * @param {string} folder @param {Git} git
 * @returns {Promise<{ repo: string, prefix: string, base: string, nested: string[], repos: string[] } | null>}  prefix: the
 *   folder’s path in its repository, ending in /, or empty at its top; repos: as Place’s
 */
export async function takeSnapshot(folder, git) {
  const top = await git(folder, ['rev-parse', '--show-toplevel', '--show-prefix']);
  if (top.code !== 0 || (await git(folder, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code !== 0) return null;
  const [first = '', prefix = ''] = top.stdout.split('\n');
  const repo = first.trim();
  const nested = await nestedIn(git, repo);
  const base = await snapshot(git, repo, nested);
  // The repository’s top as the folder is written, which a link in its path makes another than git’s.
  const written = resolve(
    folder,
    ...prefix
      .split('/')
      .filter((x) => x.trim())
      .map(() => '..'),
  );
  return { repo, prefix: prefix.trim(), base, nested, repos: [...new Set([repo, written])] };
}

/**
 * Where a child works in its worktree: as far below its top as its parent is in its repository. Without a trailing
 * slash, which a host’s path can’t have (checkHostPath, shared/remote-settings.mjs). @param {string} dir @param {string} prefix
 */
export const folderIn = (dir, prefix) => join(dir, prefix).replace(/\/+$/, '');

/**
 * That folder, reached through no link: each step below `dir` must be a folder, and one that isn’t there is made. What
 * the other end names as the prefix, or commits at it, can’t put the child, and what it’s granted, in a folder elsewhere.
 * @param {string} dir @param {string} prefix @returns {Promise<string>}
 */
export async function folderThrough(dir, prefix) {
  let at = dir;
  for (const part of prefix.split('/').filter(Boolean)) {
    if (part === '.' || part === '..') throw new Error(`${prefix} isn’t a folder in the worktree`);
    at = join(at, part);
    let st = await lstat(at).catch(() => null);
    if (!st) {
      await mkdir(at);
      st = await lstat(at);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) throw new Error(`${at} is a link or a file, where the child’s folder goes`);
  }
  return folderIn(dir, prefix);
}

/**
 * The child’s worktree at `dir`, on a new branch from a snapshot of `folder`. Null where there’s none to make: a folder
 * that isn’t in a git repository, or is in one with no commit yet.
 * @param {{ folder: string, dir: string, branch: string, git?: Git }} o
 * @returns {Promise<Place | null>}
 */
export async function openPlace({ folder, dir, branch, git = defaultGit }) {
  const snap = await takeSnapshot(folder, git);
  if (!snap) return null;
  const { repo, prefix, base, nested, repos } = snap;
  await mkdir(dirname(dir), { recursive: true });
  // Whether the branch was there before is asked first: git can make it and then fail the checkout, and only a branch
  // this start made goes with it.
  const { added, before } = await inRepoQueue(await queueOf(git, repo), async () => ({
    before: await branchThere(git, repo, branch),
    added: await git(repo, ['-c', 'submodule.recurse=false', 'worktree', 'add', '-b', branch, dir, base]),
  }));
  const place = {
    folder: folderIn(dir, prefix),
    dir,
    repo,
    branch,
    base,
    repos,
    ...(nested.length ? { without: nested.slice(0, NAMED_FILES) } : {}),
  };
  if (added.code !== 0) {
    await dropPlace(place, { git, keepBranch: before });
    throw new Error(gitsReason(added));
  }
  await folderThrough(dir, prefix).catch(async (e) => {
    await dropPlace(place, { git });
    throw e;
  });
  // Both where the parent works and at the top, since Claude Code reads either.
  for (const at of new Set(['', prefix])) await copySettings(repo, dir, at);
  return place;
}

/** @param {string} from @param {string} to */
async function copySettings(from, to, at) {
  const text = await readSettings(from, at);
  if (text !== null) await writeSettings(to, at, text);
}

/**
 * The files that differ between the snapshot and what a child left: the first NAMED_FILES, and how many in all, read as
 * git lists them, however many there are. @param {Git} git @param {string} at @param {string} base @param {string} head
 * @returns {Promise<{ files: string[], count: number }>}
 */
async function changedSince(git, at, base, head) {
  /** @type {string[]} */
  const files = [];
  let count = 0;
  await mustEach(git, at, ['diff', '--name-only', '-z', base, head], (path) => {
    if (!path) return;
    if (files.length < NAMED_FILES) files.push(path);
    count++;
  });
  return { files, count };
}

/** @param {string} branch @param {{ files: string[], count: number }} changed */
const leftOn = (branch, { files, count }) => ({ branch: count ? branch : null, files, more: count - files.length });

const NONE = Object.freeze({ files: [], count: 0 });

/**
 * The child is done: what it left is committed to its branch, what git ignores is kept beside the worktrees, its worktree
 * goes, and so does its branch if nothing on it differs from the snapshot. If what it left can’t be committed or kept,
 * the worktree stays, and `why` says so: its work is there.
 * @param {Place} place @param {{ message: string, git?: Git }} o
 * @returns {Promise<{ branch: string | null, files: string[], more: number, kept?: import('./child-keep.mjs').Kept, why?: string, dropped?: string[] }>}
 *   files: what differs from the snapshot, the first NAMED_FILES of them, and how many more; kept: where its ignored files
 *   are; dropped: what it changed that sets up a harness, which a child here of a parent on a host gives none of back
 *   (child-setups.mjs)
 */
export async function closePlace(place, { message, git: asked = defaultGit }) {
  const { dir, repo, branch, base } = place;
  // A worktree from a cache holds what came from another computer: no config but its own (bundle-checks.mjs).
  const git = repo.split('/').includes(CACHES) ? ownConfigOnly(asked) : asked;
  try {
    // Closed before, and the answer was lost, as when a daemon restarts: its branch, if it has one, still holds its work.
    if (!(await exists(dir))) {
      const kept = await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]);
      const changed = kept.code === 0 ? await changedSince(git, repo, base, kept.stdout.trim()) : NONE;
      return changed.count ? leftOn(branch, changed) : { ...leftOn(branch, NONE), why: 'its worktree was already gone' };
    }
    // A branch holds no repository nested in it, so the worktree stays rather than lose the child’s.
    const [own] = await nestedIn(git, dir);
    if (own) throw new Error(`it holds a repository of its own, ${own}`);
    // One that leaves out what sets up a harness stages what it left there too, and gives none of it back below. Postbox’s
    // own record says which one it is, never the worktree, whose config the child can change.
    const leftOut = place.noSetups === true;
    await must(git, dir, ['add', '-A', ...(leftOut ? ['--sparse'] : [])]);
    if ((await git(dir, ['diff', '--cached', '--quiet'])).code !== 0) await must(git, dir, ['commit', '--no-verify', '-m', message], { env: IDENTITY });
    // Wherever the child left HEAD: what it committed on another branch, or on none, is its work too.
    const ended = await must(git, dir, ['rev-parse', 'HEAD']);
    const { head, dropped } = leftOut ? await withoutSetups(git, dir, base, ended) : { head: ended, dropped: [] };
    const changed = await changedSince(git, dir, base, head);
    const kept = await keepIgnored(git, place); // what git ignores, or it would go with the worktree (#2594)
    await removeWorktree(git, repo, dir);
    const queue = await queueOf(git, repo);
    await inRepoQueue(queue, () => must(git, repo, ['branch', '--force', branch, head]));
    if (!changed.count) await inRepoQueue(queue, () => git(repo, ['branch', '-D', branch]));
    return {
      ...leftOn(branch, changed),
      ...(dropped.length ? { dropped: dropped.slice(0, NAMED_FILES) } : {}),
      ...(kept ? { kept } : {}),
    };
  } catch (e) {
    return { branch, files: [], more: 0, why: /** @type {Error} */ (e).message };
  }
}

/**
 * Takes away a worktree whose child never started, with its branch, unless `keepBranch`: one that was there before.
 * @param {Place} place @param {{ git?: Git, keepBranch?: boolean }} [o]
 */
export async function dropPlace({ dir, repo, branch }, { git = defaultGit, keepBranch = false } = {}) {
  await removeWorktree(git, repo, dir);
  if (!keepBranch) await inRepoQueue(await queueOf(git, repo), () => git(repo, ['branch', '-D', '--end-of-options', branch]));
}

/** Whether `branch` is in `repo` now. @param {Git} git @param {string} repo @param {string} branch */
export async function branchThere(git, repo, branch) {
  return (await git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code === 0;
}
