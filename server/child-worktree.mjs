// A child agent’s own git worktree (#1614; designs/architecture/child-sessions.md, “Its files”): made from a snapshot of
// its parent’s folder, so it sees what the parent sees, uncommitted work included, and closed with the child: what it
// left is committed to its branch, which stays only if it holds a change. Every git command runs as the agents’ other
// worktrees’ do, with the repository’s hooks and filters off (ledger-git.mjs).

import { copyFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { escapeRegExp } from '../shared/regex.mjs';
import { copyIndex } from './adapters/agent-index-copy.mjs';
import { gitTimeoutFor } from './adapters/agent-worktree.mjs';
import { exists, gitsReason, removeWorktree } from './adapters/worktree-state.mjs';
import { runGit } from './ledger-git.mjs';

/** @typedef {import('./adapters/agent-worktree.mjs').Git} Git */
/**
 * @typedef {{ folder: string, dir: string, repo: string, branch: string, base: string, repos: string[] }} Place
 *   folder: where the child works, in its worktree; dir: the worktree’s top; repo: the repository’s, of the parent;
 *   base: the snapshot’s commit, which its branch started at; repos: the repository’s top as git says it, and as the
 *   parent’s folder is written, which a link in its path makes another
 */

/** git as Postbox runs it (ledger-git.mjs). @type {Git} */
const defaultGit = (cwd, args, o) => runGit(cwd, args, { ...gitTimeoutFor(args), ...o });

/** Whose commits these are: Postbox’s, since neither the person nor the agent made them. */
const IDENTITY = Object.freeze({
  GIT_AUTHOR_NAME: 'Postbox',
  GIT_AUTHOR_EMAIL: 'postbox@postbox.invalid',
  GIT_COMMITTER_NAME: 'Postbox',
  GIT_COMMITTER_EMAIL: 'postbox@postbox.invalid',
});

/** The rules saved for a folder, which git usually ignores: a child without them would be denied less than its parent. */
const LOCAL_SETTINGS = join('.claude', 'settings.local.json');

/** How many of the files a child changed its result names. */
const NAMED_FILES = 50;

/** Runs git, and throws with git’s reason when it refuses. @param {Git} git @param {string} cwd @param {string[]} args @param {object} [o] */
async function must(git, cwd, args, o) {
  const r = await git(cwd, args, o);
  if (r.code !== 0) throw new Error(gitsReason(r));
  return r.stdout.trim();
}

/**
 * A commit of everything in a folder’s repository as it is now: committed, staged, changed and new, not what git
 * ignores. It’s built on a copy of the index, so the folder, its index and its stash don’t change.
 * @param {Git} git @param {string} repo @returns {Promise<string>}
 */
async function snapshot(git, repo) {
  const dir = await mkdtemp(join(tmpdir(), 'postbox-child-'));
  try {
    const index = join(dir, 'index');
    const own = resolve(repo, await must(git, repo, ['rev-parse', '--git-path', 'index']));
    if (!(await copyIndex(own, index))) throw new Error('its index isn’t a file Postbox can copy');
    await must(git, repo, ['add', '-A'], { index });
    const tree = await must(git, repo, ['write-tree'], { index });
    return await must(git, repo, ['commit-tree', tree, '-p', 'HEAD', '-m', 'What its parent’s folder held'], { env: IDENTITY });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * The child’s worktree at `dir`, on a new branch from a snapshot of `folder`. Null where there’s none to make: a folder
 * that isn’t in a git repository, or is in one with no commit yet.
 * @param {{ folder: string, dir: string, branch: string, git?: Git }} o
 * @returns {Promise<Place | null>}
 */
export async function openPlace({ folder, dir, branch, git = defaultGit }) {
  const top = await git(folder, ['rev-parse', '--show-toplevel', '--show-prefix']);
  if (top.code !== 0 || (await git(folder, ['rev-parse', '--verify', '--quiet', 'HEAD'])).code !== 0) return null;
  const [first = '', prefix = ''] = top.stdout.split('\n');
  const repo = first.trim();
  const base = await snapshot(git, repo);
  await mkdir(dirname(dir), { recursive: true });
  const added = await git(repo, ['-c', 'submodule.recurse=false', 'worktree', 'add', '-b', branch, dir, base]);
  const written = resolve(
    folder,
    ...prefix
      .split('/')
      .filter((x) => x.trim())
      .map(() => '..'),
  );
  const place = { folder: join(dir, prefix.trim()), dir, repo, branch, base, repos: [...new Set([repo, written])] };
  if (added.code !== 0) {
    await dropPlace(place, { git });
    throw new Error(gitsReason(added));
  }
  // Both where the parent works and at the top, since Claude Code reads either.
  for (const at of new Set(['', prefix.trim()])) await copySettings(join(repo, at), join(dir, at));
  return place;
}

/** @param {string} from @param {string} to */
async function copySettings(from, to) {
  if (!(await exists(join(from, LOCAL_SETTINGS)))) return;
  await mkdir(dirname(join(to, LOCAL_SETTINGS)), { recursive: true });
  await copyFile(join(from, LOCAL_SETTINGS), join(to, LOCAL_SETTINGS));
}

/** Whether a path is a folder or in it. @param {string} path @param {string} folder */
const within = (path, folder) => path === folder || path.startsWith(`${folder}${sep}`);

/**
 * Where a folder is in the children’s copies of it, and in theirs. @param {Place[]} places @param {string} folder @returns {string[]}
 */
export function copiesOf(places, folder) {
  return places.flatMap((p) => {
    const top = p.repos.find((repo) => within(folder, repo));
    if (!top || within(folder, p.dir)) return [];
    const copy = join(p.dir, relative(top, folder));
    return [
      copy,
      ...copiesOf(
        places.filter((x) => x !== p),
        copy,
      ),
    ];
  });
}

/**
 * The task with each path to the parent’s folder turned into the same one in the child’s copy: an agent names files as it
 * sees them, and a child that followed such a path worked in its parent’s folder. @param {string} task @param {Place} place
 */
export function inPlace(task, { repos, dir }) {
  const said = (/** @type {string} */ text, /** @type {string} */ top) =>
    text.replace(new RegExp(`${escapeRegExp(top)}(?=/|$|[^\\w.-]|\\.(?:\\s|$))`, 'g'), () => dir);
  return repos.toSorted((a, b) => b.length - a.length).reduce(said, task);
}

/**
 * Claude Code rules that keep a child’s edits out of its parent’s folder. None where its own copy is inside that folder,
 * as when Postbox’s data folder is: they’d shut it out of its own. @param {Place} place @returns {string[]}
 */
export const keepOut = ({ repos, dir }) => repos.filter((top) => !within(dir, top)).map((top) => `Edit(/${top}/**)`);

/**
 * The child is done: what it left is committed to its branch, its worktree goes, and so does its branch if nothing on it
 * differs from the snapshot. If what it left can’t be committed, the worktree stays, and `why` says so: its work is there.
 * @param {Place} place @param {{ message: string, git?: Git }} o
 * @returns {Promise<{ branch: string | null, files: string[], more: number, why?: string }>}  files: what differs from the
 *   snapshot, the first NAMED_FILES of them, and how many more
 */
export async function closePlace(place, { message, git = defaultGit }) {
  const { dir, repo, branch, base } = place;
  if (!(await exists(dir))) return { branch: null, files: [], more: 0, why: 'its worktree was already gone' };
  try {
    await must(git, dir, ['add', '-A']);
    if ((await git(dir, ['diff', '--cached', '--quiet'])).code !== 0) await must(git, dir, ['commit', '--no-verify', '-m', message], { env: IDENTITY });
    // Wherever the child left HEAD: what it committed on another branch, or on none, is its work too.
    const head = await must(git, dir, ['rev-parse', 'HEAD']);
    const changed = (await must(git, dir, ['diff', '--name-only', '-z', base, head])).split('\0').filter(Boolean);
    await removeWorktree(git, repo, dir);
    await must(git, repo, ['branch', '--force', branch, head]);
    if (!changed.length) await git(repo, ['branch', '-D', branch]);
    return { branch: changed.length ? branch : null, files: changed.slice(0, NAMED_FILES), more: Math.max(0, changed.length - NAMED_FILES) };
  } catch (e) {
    return { branch, files: [], more: 0, why: /** @type {Error} */ (e).message };
  }
}

/** @param {string} word */
const quoted = (word) => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * The command that puts a child’s changes, and only those, in its parent’s files: all of them, or none if one doesn’t fit.
 * diff-tree, since `git diff` writes a patch the person’s own settings shape. @param {Place} place
 */
export const applyCommand = ({ repo, base, branch }) => `git -C ${quoted(repo)} diff-tree -p --binary ${base} ${branch} | git -C ${quoted(repo)} apply`;

/** The command that deletes a child’s branch, once its parent has what it wants of it. @param {Place} place */
export const dropCommand = ({ repo, branch }) => `git -C ${quoted(repo)} branch -D ${branch}`;

/** Takes away a worktree whose child never started, with its branch. @param {Place} place @param {{ git?: Git }} [o] */
export async function dropPlace({ dir, repo, branch }, { git = defaultGit } = {}) {
  await removeWorktree(git, repo, dir);
  await git(repo, ['branch', '-D', branch]);
}
