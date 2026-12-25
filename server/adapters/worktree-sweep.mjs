// Removing the worktrees nobody uses any more (#2230, designs/architecture/disk.md, “Agents’ worktrees”). An agent’s
// worktree (agent-worktree.mjs) outlives its persona and its project. Once either is gone, no turn starts there again,
// and the worktree goes if nothing in it would be lost. Its branch always stays, in the person’s repository, with its
// commits, so what counts is what only the folder and its record hold: anything uncommitted, untracked or ignored keeps
// it, but for installed packages and Postbox’s own plugin. So do a lock, a rebase or the like half done, a repository
// inside it, and anything git can’t answer. Git removes it, never forced, and its refusal stands.
//
// Git deletes a folder file by file, so one it was stopped in (its timeout, Postbox closing, a crash) is left in part,
// which reads as changes nobody committed. So the worktree’s record in its repository is written beside it first, in
// <worktree>.removing: a pass that finds that file checks what’s left against the record, and finishes.

import { execFile } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { lstat, readdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { gitPointer } from '../remote/host/agy-git-dir.mjs';
import { runGit, WHOLE_TIMEOUT_MS } from '../remote/host/git-run.mjs';
import { inRepoQueue, queueOf } from '../remote/host/repo-queue.mjs';
import { exists, gitsReason } from '../remote/host/worktree-state.mjs';
import { folderName } from './agent-own-folder.mjs';
import { worktreesRootFor } from './agent-worktree.mjs';
import { inProgress } from './agent-worktree-commit.mjs';
import { isOurPlugin, PLUGIN_DIR } from './agy-plugin-record.mjs';

/** @typedef {(args: string[], at?: { cwd: string, env?: Record<string, string> }) => Promise<{ code: number, stdout: string, stderr: string }>} Run */

const MARK = '.removing';

/** The names in a folder, none if it isn’t there. @param {string} dir */
const namesIn = (dir) => readdir(dir).catch((e) => (e.code === 'ENOENT' ? [] : Promise.reject(e)));

/** Whether the store has the project or persona a folder is named for, or is about to. @param {import('../store.mjs').Store} store @param {'project' | 'persona'} kind @param {string} name */
const known = (store, kind, name) => Boolean(store.pending[kind](name)) || Object.keys(store.state[`${kind}s`]).some((id) => folderName(id) === name);

/** Whether a path in a worktree is installed packages: in a node_modules folder, or a link of that name. @param {string} dir @param {string} path  from its top, as git prints it */
async function isPackages(dir, path) {
  const parts = path.split('/').filter(Boolean);
  const at = parts.indexOf('node_modules');
  if (at < 0) return false;
  const it = await lstat(join(dir, ...parts.slice(0, at + 1)));
  return it.isDirectory() || it.isSymbolicLink(); // git removes a link, and nothing it leads to
}

/**
 * A repository inside a worktree, at any depth, or null: git says nothing of one in a folder it tracks or ignores, and
 * its commits are nowhere else. Follows no links. @param {string} dir @param {() => boolean} may
 */
async function repositoryIn(dir, may) {
  const folders = [dir];
  for (let folder = folders.pop(); folder; folder = folders.pop()) {
    if (!may()) throw new Error('stopped');
    const entries = await readdir(folder, { withFileTypes: true });
    const names = new Set(entries.map((e) => e.name));
    const bare = ['HEAD', 'objects', 'refs'].every((n) => names.has(n));
    if (folder !== dir && (bare || names.has('.git'))) return folder.slice(dir.length + 1);
    for (const e of entries) if (e.isDirectory() && e.name !== '.git') folders.push(join(folder, e.name));
  }
  return null;
}

/**
 * Why the files of a worktree may not go, or null when none would be lost. `part`: git was stopped while it deleted
 * the folder, so a tracked file that’s missing is no change, and each .gitignore is put back, or what it ignored would
 * read as untracked.
 * @param {Run} git @param {{ dir: string, workRoot: string, part: boolean }} o
 */
async function filesKept(git, { dir, workRoot, part }) {
  const listed = await git(['ls-files', '--stage', '-v', '-z']);
  if (listed.code !== 0) return `git couldn’t list its files (${gitsReason(listed)})`;
  for (const entry of listed.stdout.split('\0').filter(Boolean)) {
    if (/^\S 160000 /.test(entry)) return 'it has submodules, or a repository inside it';
    // A file git was told to leave alone (--skip-worktree, --assume-unchanged) can have changes git doesn’t report.
    if (!entry.startsWith('H ')) return 'git was told not to look at some of its files';
  }
  if (part) {
    const ignores = (await git(['ls-files', '--deleted', '-z', '--', ':(top,glob)**/.gitignore'])).stdout.split('\0').filter(Boolean);
    if (ignores.length) await git(['checkout-index', '--', ...ignores]);
  }
  // A filter (Git LFS, git-crypt) commits something other than what’s in the file, and git calls the file unchanged.
  const filtered = await git(['ls-files', '-z', '--', ':(top)', ':(top,exclude,attr:!filter)']);
  if (filtered.code !== 0 || filtered.stdout) return 'a git filter changes some of its files as they’re committed';
  const status = await git(['status', '--porcelain', '-z', '--ignored=matching', '--untracked-files=normal']);
  if (status.code !== 0) return `git couldn’t say whether it has changes (${gitsReason(status)})`;
  for (const entry of status.stdout.split('\0').filter(Boolean)) {
    const [code, path] = [entry.slice(0, 2), entry.slice(3)];
    if (part && code === ' D') continue;
    if (code !== '!!') return 'it has changes that aren’t committed';
    if (path.endsWith(`${PLUGIN_DIR}/`) && (await isOurPlugin(workRoot, join(dir, path)))) continue;
    if (!(await isPackages(dir, path))) return `it holds ${path}, which git doesn’t keep`;
  }
  return null;
}

/** A git answer’s lines. @param {{ stdout: string }} r */
const linesOf = (r) => r.stdout.split('\n').filter(Boolean);

/**
 * Why the commits of a worktree may not be safe without it, or null: it isn’t on the branch Postbox made for this agent,
 * which keeps them, something is half done there, or its own refs or log name a commit that no branch, tag or branch’s log has.
 * @param {Run} git @param {string} record @param {(branch: string) => boolean} made  whether it’s the branch Postbox made
 */
async function commitsKept(git, record, made) {
  const midway = await inProgress(git, record);
  if (midway) return `a ${midway} is in progress there`;
  // The rest of a range of picks, and the notes of a half-done `git notes merge`. Refs in a reftable aren’t files to look for.
  for (const name of ['sequencer', 'NOTES_MERGE_WORKTREE', 'reftable']) if (await exists(join(record, name))) return `git keeps ${name} in its record`;
  const branch = (await git(['symbolic-ref', '--quiet', '--short', 'HEAD'])).stdout.trim();
  if (!made(branch)) return `it’s on ${branch || 'a commit'}, not on the branch Postbox made for it`;
  // These refs are the worktree’s alone, and go with its record.
  const refs = await git(['for-each-ref', 'refs/worktree', 'refs/bisect', 'refs/rewritten']);
  if (refs.code !== 0 || refs.stdout) return 'it has refs of its own';
  const [own, branches] = [await git(['rev-list', '--walk-reflogs', 'HEAD']), await git(['rev-list', '--walk-reflogs', '--branches'])];
  if (own.code !== 0 || branches.code !== 0) return 'git couldn’t read its log';
  const held = new Set(linesOf(branches));
  const others = [...new Set(linesOf(own))].filter((sha) => !held.has(sha));
  for (let i = 0; i < others.length; i += 1000) {
    const loose = await git(['rev-list', '--count', ...others.slice(i, i + 1000), '--not', '--branches', '--tags', '--remotes']);
    if (loose.code !== 0 || loose.stdout.trim() !== '0') return 'a commit was made there that no branch has';
  }
  return null;
}

/**
 * Deletes what a stopped removal left, checked file by file just before, a name at a time so a close can stop it.
 * @param {string} dir @param {() => boolean} may
 */
async function deleteRest(dir, may) {
  for (const name of await namesIn(dir)) {
    if (!may()) throw new Error('stopped partway: the next start goes on');
    await rm(join(dir, name), { recursive: true, force: true });
  }
  await rmdir(dir);
}

/**
 * Removes one worktree whose persona or project is gone, unless something in it would be lost.
 * @param {string} dir
 * @param {{ git: Run, workRoot: string, made: (branch: string) => boolean, may: () => boolean, saved: () => Promise<void> }} o
 *   made: whether a branch is the one Postbox made for it; may: asks the store again whether it may go; saved: settles once the delete
 *   that let it go is on disk
 * @returns {Promise<string | null>}  why it stayed, or null once it’s gone
 */
async function remove(dir, { git, workRoot, made, may, saved }) {
  const mark = dir + MARK;
  const marked = (await readFile(mark, 'utf8').catch(() => '')) || null; // empty, after a power cut: no mark
  const there = await lstat(dir).catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e)));
  if (there && !there.isDirectory()) return 'it isn’t a folder';
  // A worktree’s .git is a file. A folder is a repository someone made where a removal was cut off.
  if ((await lstat(join(dir, '.git')).catch(() => null))?.isDirectory()) return 'it holds a repository of its own';
  const pointer = marked ?? gitPointer(await readFile(join(dir, '.git'), 'utf8'), 'gitdir: ');
  const record = pointer && resolve(dir, pointer);
  const common = record && gitPointer(await readFile(join(record, 'commondir'), 'utf8').catch(() => ''));
  if (!record || !common) {
    if (there) return marked === null ? 'its repository doesn’t know it' : 'git removed it from the repository, but couldn’t delete all of its files';
    await rm(mark, { force: true }); // removed whole, and Postbox stopped before it dropped the mark
    return null;
  }
  // Git is pinned to the record: part of a folder may have lost its .git, and git run there would find another repository.
  const here = (/** @type {string[]} */ args) => git(args, { cwd: record, env: { GIT_DIR: record, GIT_WORK_TREE: dir } });
  if (await exists(join(record, 'locked'))) return 'it’s locked';
  const why = (await commitsKept(here, record, made)) || (there && (await filesKept(here, { dir, workRoot, part: marked !== null })));
  if (why) return why;
  const inside = there && (await repositoryIn(dir, may));
  if (inside) return `it holds a repository of its own, ${inside}`;
  await saved();
  if (marked === null) {
    await writeFile(`${mark}.tmp`, record);
    await rename(`${mark}.tmp`, mark);
  } else if (there) await deleteRest(dir, may);
  const commonDir = resolve(record, common);
  const key = await queueOf((cwd, args) => git(args, { cwd }), commonDir);
  const done = await inRepoQueue(key, () => git(['worktree', 'remove', dir], { cwd: commonDir }));
  if (await exists(dir)) {
    const failed = /^error: .*$/m.exec(done.stderr)?.[0];
    if (failed) return `git couldn’t delete all of it (${failed}). See who may change its files`;
    if (!/^fatal:/m.test(done.stderr)) return 'git was stopped before it had deleted all of it, and Postbox goes on at its next start';
    await rm(mark, { force: true }); // refused, with nothing deleted
    return `git refused to remove it (${gitsReason(done)})`;
  }
  await rm(mark, { force: true });
  return null;
}

/** A worktree Postbox made, by its folder and the ids in its path. @typedef {{ dir: string, project: string, persona: string }} Made */

/**
 * A path as it’s written, and as the disk has it: its links followed, and its case the disk’s own, since a disk can take
 * either. What isn’t there yet is under the nearest folder that is. @param {string} path @returns {string[]}
 */
function formsOf(path) {
  const written = resolve(path);
  try {
    return [written, realpathSync.native(written)];
  } catch {
    const above = dirname(written);
    return above === written ? [written] : [written, join(/** @type {string} */ (formsOf(above).at(-1)), basename(written))];
  }
}

/**
 * Whether a worktree is in use: its persona and project both exist, or it was made the folder of a project, an agent or
 * a conversation that does, to go on with its work. @param {import('../store.mjs').Store} store @param {Made} w
 */
function inUse(store, { dir, project, persona }) {
  if (known(store, 'project', project) && known(store, 'persona', persona)) return true;
  const here = formsOf(dir).map((d) => d + sep);
  const uses = (/** @type {unknown} */ folder) => typeof folder === 'string' && formsOf(folder).some((f) => here.some((d) => `${f}${sep}`.startsWith(d)));
  // As written, so a folder given behind a commit still under way counts.
  const agents = Object.keys(store.state.personas).map((id) => store.pending.persona(id) ?? {});
  const records = [...Object.values(store.pending.projects()), ...agents, ...Object.values(store.pending.sessions())];
  return records.some((r) => [r.folder, ...(r.addDirs ?? []), ...(r.readDirs ?? [])].some(uses));
}

/** The worktrees under `<data>/worktrees` whose persona or project doesn’t exist now. @param {import('../store.mjs').Store} store @param {string} workRoot @returns {Promise<Made[]>} */
export async function deletedWorktrees(store, workRoot) {
  const root = worktreesRootFor(workRoot);
  /** @type {Made[]} */ const found = [];
  for (const project of await namesIn(root)) {
    if (!(await lstat(join(root, project))).isDirectory()) continue; // a link leads to someone’s own worktrees, perhaps
    for (const name of new Set((await namesIn(join(root, project))).map((n) => basename(n, MARK)))) {
      // <persona id>-<8 hex digits of its repository’s hash>: anything else isn’t one Postbox made.
      const persona = /^(.+)-[0-9a-f]{8}$/.exec(name)?.[1];
      if (persona) found.push({ dir: join(root, project, name), project, persona });
    }
  }
  return found.filter((w) => !inUse(store, w));
}

/**
 * Removes the worktrees given, each only while its persona or project is still gone. A failure on one keeps it, is
 * logged, and the pass goes on.
 * @param {import('../store.mjs').Store} store @param {string} workRoot @param {Made[]} gone  as deletedWorktrees gave them
 * @param {{ signal: AbortSignal, log: (line: string) => void, exec?: typeof execFile }} o  exec: how git is run, for tests
 */
export async function sweepWorktrees(store, workRoot, gone, { signal, log, exec = execFile }) {
  for (const w of gone) {
    const { dir, project, persona } = w;
    // Read from the store each time, and as each git starts, so nothing runs between the answer and git’s removal.
    const may = () => !signal.aborted && store.writable && !store.retiring && !inUse(store, w);
    if (!may()) continue;
    const asked = /** @type {any} */ (
      (file, args, o, cb) => (may() ? exec(file, args, { ...o, signal }, cb) : cb(Object.assign(new Error(), { code: 1 }), '', 'fatal: it’s in use'))
    );
    const git = (/** @type {string[]} */ args, at = { cwd: dirname(dir) }) => runGit(at.cwd, args, { ...at, timeoutMs: WHOLE_TIMEOUT_MS, exec: asked });
    // As agent-worktree.mjs’s branchFor names it, whatever handle the agent had.
    const made = (/** @type {string} */ branch) => branch.startsWith(`postbox/${project}-`) && branch.endsWith(`-${persona}`);
    const why = await remove(dir, { git, workRoot, made, may, saved: () => store.flush() }).catch((e) => `it couldn’t be read or removed (${e.message})`);
    if (!may()) continue;
    log(
      why
        ? `Postbox kept ${dir}, the worktree of a deleted agent or project: ${why}. Delete the folder yourself when you don’t need it.`
        : `Postbox removed ${dir}: its agent or project was deleted, and it held nothing that isn’t committed. Its branch stays in the repository.`,
    );
    await rmdir(dirname(dir)).catch(() => {}); // the project’s folder, once it’s empty
  }
}
