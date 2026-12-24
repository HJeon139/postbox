// A temporary agent’s folder on another computer than its parent’s (#2592; designs/architecture/child-sessions.md, “On
// another computer”): its parent’s snapshot goes there as a git bundle, with its whole history the first time, and the
// branch it leaves comes back as one. It runs where git does: on this computer, or in a host’s daemon.
// - The sending end keeps the snapshot under a ref of its own (SNAPSHOTS), since nothing else points at it and git would
//   prune it while the child works; the ref goes once its branch is back.
// - The other end keeps a bare repository per project, a cache, named by the project’s first commit, which is the same on
//   every computer. It keeps the last KEEP snapshots it got under the same refs, and names them before a bundle is made,
//   so the bundle leaves out what it has.
// - A bundle that comes in is verified, must hold just the ref Postbox named at the commit it said, and is fetched with
//   transfer.fsckObjects. Nothing is checked out from it but the child’s worktree, and no hook runs (git-run.mjs).

import { statfs as fsStatfs, lstat, mkdir, realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { REMOTE_LIMITS } from '../../../shared/remote-protocol.mjs';
import { CACHES, NAMED_FILES } from '../../../shared/remote-protocol-place.mjs';
import { fetchBundle, HISTORY_TIMEOUT_MS, ownConfigOnly } from './bundle-checks.mjs';
import { bundleWriter } from './bundle-write.mjs';
import { branchThere, folderThrough } from './child-place.mjs';
import { refuseSetupLookalikes, SETUPS } from './child-setups.mjs';
import { readSettings, writeSettings } from './local-settings.mjs';
import { inRepoQueue } from './repo-queue.mjs';
import { exists, gitsReason, mustEach, removeWorktree } from './worktree-state.mjs';

export { CACHES } from '../../../shared/remote-protocol-place.mjs';
export { fetchBundle, GIT_FLOOR, gitFloor, HISTORY_TIMEOUT_MS } from './bundle-checks.mjs';

/** @typedef {import('./child-place.mjs').Git} Git @typedef {import('./child-place.mjs').Place} Place */
/** @typedef {import('./bundle-write.mjs').Sum} Sum */
/** @typedef {{ at: string, text: string }} Settings  a folder’s saved rules, by where they are in the repository */

/** Where a snapshot is kept while its child works, on both ends. */
export const SNAPSHOTS = 'refs/postbox/snapshots';
/** How many snapshots a cache names when asked what it has. */
export const KEEP = 20;

const COMMIT_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const WHOLE = { timeoutMs: HISTORY_TIMEOUT_MS };

/** Runs git, and throws with git’s reason when it refuses. @param {Git} git @param {string} cwd @param {string[]} args @param {object} [o] */
async function must(git, cwd, args, o) {
  const r = await git(cwd, args, o);
  if (r.code !== 0) throw new Error(gitsReason(r));
  return r.stdout.trim();
}

/**
 * A snapshot’s ref, by its commit (the design’s seventh security rule): two children of one snapshot share it, and two of
 * one name in two conversations never do. @param {string} base
 */
export const snapshotRef = (base) => `${SNAPSHOTS}/${base}`;

/**
 * Throws when a repository is shallow: its history ends where the clone stopped, so the other end couldn’t check what it
 * gets (the design’s “On another computer”). @param {Git} git @param {string} repo
 */
export async function refuseShallow(git, repo) {
  if ((await must(git, repo, ['rev-parse', '--is-shallow-repository'])) === 'true')
    throw new Error(`${repo} is a shallow clone, so its folder can’t go to another computer: fetch its whole history first (git fetch --unshallow)`);
}

/** The project’s name on every computer: its first commit, the least if it has several. @param {Git} git @param {string} repo @param {string} base */
export async function projectKey(git, repo, base) {
  const roots = (await must(git, repo, ['rev-list', '--max-parents=0', base])).split('\n').filter(Boolean);
  return roots.sort()[0];
}

/** The rules saved at the top and where the parent works, to go with its snapshot. @param {string} repo @param {string} prefix @returns {Promise<Settings[]>} */
export async function settingsOf(repo, prefix) {
  /** @type {Settings[]} */
  const found = [];
  for (const at of new Set(['', prefix])) {
    const text = await readSettings(repo, at);
    if (text !== null && Buffer.byteLength(text) <= REMOTE_LIMITS.fileBytes) found.push({ at, text });
  }
  return found;
}

/**
 * Keeps the snapshot while its child works, and writes a bundle of it to `out` without what the other end named it has:
 * its size and SHA-256, or null when that end has all of it already. @param {{ repo: string, name: string, base: string, have: string[], out: string, git: Git }} o
 */
export async function bundleSnapshot({ repo, base, have, out, git }) {
  await must(git, repo, ['update-ref', snapshotRef(base), base]);
  // What the other end names: only a full id, after --end-of-options, and only one this repository has (rule 7).
  // COMMIT_RE admits only hex, so no id can read as an option: --end-of-options is a second guard, kept for that.
  const known = [];
  for (const c of have)
    if (COMMIT_RE.test(c) && (await git(repo, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${c}^{commit}`])).code === 0) known.push(c);
  const not = known.map((c) => `^${c}`);
  if ((await must(git, repo, ['rev-list', '--count', '--end-of-options', base, ...not])) === '0') return null;
  return writeBundle(git, repo, [snapshotRef(base), ...not], out);
}

/**
 * Writes a bundle of `refs` to `out`, hashed as git writes it (bundle-write.mjs). Its size and SHA-256.
 * @param {Git} git @param {string} repo @param {string[]} refs @param {string} out @returns {Promise<Sum>}
 */
async function writeBundle(git, repo, refs, out) {
  /** @type {Partial<Sum>} */
  const sum = {};
  await must(git, repo, ['bundle', 'create', '-', '--end-of-options', ...refs], { ...WHOLE, exec: bundleWriter(out, sum) });
  return /** @type {Sum} */ (sum);
}

/** Lets a snapshot go, once no child of it is left. @param {{ repo: string, base: string, git: Git }} o */
export async function dropSnapshot({ repo, base, git }) {
  await git(repo, ['update-ref', '-d', snapshotRef(base)]);
}

/**
 * The folder `names` under `root`, as it really is: the root resolved once, as macOS’s `/var` is a link to `/private/var`,
 * and every step below it a real folder or not there yet, never a link (the design’s fifth security rule).
 * @param {string} root @param {string[]} names @returns {Promise<string>}
 */
export async function under(root, ...names) {
  await mkdir(root, { recursive: true });
  let at = await realpath(root);
  for (const name of names) {
    at = join(at, name);
    const st = await lstat(at).catch(() => null);
    if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Error(`${at} is a link or a file, where Postbox makes a folder`);
  }
  return at;
}

/** A project’s cache under `root`, made if it isn’t there. @param {string} root @param {string} key @param {Git} git */
export async function cacheFor(root, key, git) {
  if (!COMMIT_RE.test(key)) throw new Error('that isn’t a project’s first commit');
  const cache = await under(root, CACHES, `${key}.git`);
  if (!(await exists(join(cache, 'HEAD')))) {
    await mkdir(cache, { recursive: true });
    await must(git, cache, ['init', '--bare', '--quiet']);
  }
  return cache;
}

/** The snapshots a cache holds, newest first, KEEP at most. @param {string} cache @param {Git} git @returns {Promise<string[]>} */
export async function haveIn(cache, git) {
  const r = await git(cache, ['for-each-ref', '--sort=-committerdate', `--count=${KEEP}`, '--format=%(objectname)', `${SNAPSHOTS}/`]);
  return r.code === 0 ? [...new Set(r.stdout.split('\n').filter(Boolean))] : [];
}

/**
 * Forgets the snapshots past the newest KEEP that no child there still works from, whose history the newer ones mostly
 * hold, then lets git clean up if it’s due. It runs in the cache’s queue, so never while a bundle is fetched into it,
 * and one cache at a time. @param {string} cache @param {Git} git
 */
async function prune(cache, git) {
  const r = await git(cache, ['for-each-ref', '--sort=-committerdate', '--format=%(refname) %(objectname)', `${SNAPSHOTS}/`]);
  const old = r.stdout.split('\n').filter(Boolean).slice(KEEP);
  if (!old.length) return;
  const branches = (await git(cache, ['for-each-ref', '--format=%(objectname)', 'refs/heads/'])).stdout.split('\n').filter(Boolean);
  let dropped = 0;
  for (const line of old) {
    const [ref, commit] = line.split(' ');
    const used = await someAsync(branches, async (b) => (await git(cache, ['merge-base', '--is-ancestor', commit, b])).code === 0);
    if (!used && (await git(cache, ['update-ref', '-d', ref])).code === 0) dropped++;
  }
  // In the cache’s queue, in the foreground: git’s own default for when, which the cache’s config doesn’t change.
  if (dropped) await git(cache, ['-c', 'gc.auto=6700', 'gc', '--auto', '--quiet'], /** @type {any} */ ({ ...WHOLE, foreign: true }));
}

/** Whether `ok` holds for any of `items`, asked one at a time. @template T @param {T[]} items @param {(item: T) => Promise<boolean>} ok */
async function someAsync(items, ok) {
  for (const item of items) if (await ok(item)) return true;
  return false;
}

/** What a disk keeps free whatever is written to it, as Postbox keeps for uploads (DISK_RESERVE, server/disk-room.mjs). */
const KEEP_FREE = 1024 ** 3;

/**
 * Throws unless checking out `base` leaves 1 GiB free where it goes (the design’s second security rule): its size
 * unpacked, the sum of the files in its tree, since a bundle that compresses well can grow many times over.
 * @param {Git} git @param {string} cache @param {string} base @param {string} where @param {typeof fsStatfs} statfs
 */
async function roomUnpacked(git, cache, base, where, statfs) {
  let size = 0;
  await mustEach(git, cache, ['ls-tree', '-r', '-l', '-z', '--end-of-options', base], (entry) => {
    size += Number(entry.split('\t')[0].split(/\s+/)[3]) || 0;
  });
  const { bsize, bavail } = await statfs(where);
  if (bsize * bavail - size < KEEP_FREE)
    throw new Error(`there isn’t room to check it out: it needs ${Math.ceil(size / 1024 ** 2)} MiB unpacked, with the 1 GiB kept free`);
}

/**
 * The child’s worktree at `dir`, from its cache: what `bundle` brings is fetched first, or, with none, the cache must have
 * the snapshot already. `repos` and `without` are its parent’s, as Place says. `noSetups` leaves out the folders a harness
 * loads a setup from (SETUPS), for a child here of a parent on a host.
 * @param {{ cache: string, bundle: string | null, name: string, base: string, prefix: string, dir: string, branch: string,
 *   settings: Settings[], repos: string[], without?: string[], noSetups?: boolean, statfs?: typeof fsStatfs, git: Git }} o
 * @returns {Promise<Place>}
 */
export async function openFromBundle({
  cache,
  bundle,
  base,
  prefix,
  dir: asked,
  branch,
  settings,
  repos,
  without = [],
  noSetups = false,
  statfs = fsStatfs,
  git,
}) {
  return inRepoQueue(cache, async () => {
    if (bundle) await fetchBundle({ repo: cache, bundle, ref: snapshotRef(base), to: snapshotRef(base), at: base, cache: true, git });
    else await must(git, cache, ['update-ref', snapshotRef(base), base]);
    await prune(cache, git);
    if (noSetups) await refuseSetupLookalikes(git, cache, base);
    // Its folder is made through no link, below the root as it was resolved, which is the path every step after uses:
    // worktree add makes it, and finds nothing there.
    const dir = join(await under(dirname(asked)), basename(asked));
    if (await lstat(dir).catch(() => null)) throw new Error(`${dir} is there already, as a folder, a file or a link`);
    await roomUnpacked(git, cache, base, dirname(dir), statfs);
    // What came from another computer is checked out with git’s own folders protected on every file system.
    const protect = ['-c', 'core.protectHFS=true', '-c', 'core.protectNTFS=true'];
    const own = ownConfigOnly(git); // what came from another computer is checked out with no config but its own
    const checkout = noSetups ? ['--no-checkout'] : [];
    let folder;
    // Asked before the add, since git can make the branch and then fail the checkout: only a branch this start made goes.
    const before = await branchThere(own, cache, branch);
    try {
      await must(own, cache, [...protect, '-c', 'submodule.recurse=false', 'worktree', 'add', ...checkout, '-b', branch, dir, base], WHOLE);
      if (noSetups) {
        await must(own, dir, ['sparse-checkout', 'set', '--no-cone', '/*', ...SETUPS.map((p) => `!${p}`)]);
        await must(own, dir, [...protect, 'checkout', '--quiet'], WHOLE);
      }
      for (const s of settings) await writeSettings(dir, s.at, s.text);
      folder = await folderThrough(dir, prefix);
    } catch (e) {
      // What a failed start made goes with it: the folder, the worktree git registered, and its branch, never a branch
      // that was there before it, such as one an earlier child of the same name left here.
      await removeWorktree(own, cache, dir);
      if (!before) await own(cache, ['branch', '-D', '--end-of-options', branch]);
      throw e;
    }
    return {
      folder,
      dir,
      repo: cache,
      branch,
      base,
      repos,
      ...(without.length ? { without: without.slice(0, NAMED_FILES) } : {}),
      ...(noSetups ? { noSetups: true } : {}), // what its close goes by (closePlace)
    };
  });
}

/**
 * A bundle of the branch a child left in its cache, past its snapshot, at `out`: its size and SHA-256, or null when it
 * left none.
 * @param {{ cache: string, branch: string | null, base: string, out: string, git: Git }} o
 */
export async function bundleBranch({ cache, branch, base, out, git }) {
  if (!branch || (await git(cache, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])).code !== 0) return null;
  return writeBundle(git, cache, [`refs/heads/${branch}`, `^${base}`], out);
}

/** Takes the branch out of the cache, once its parent has it. @param {{ cache: string, branch: string, git: Git }} o */
export async function dropBranch({ cache, branch, git }) {
  await inRepoQueue(cache, () => git(cache, ['branch', '-D', branch]));
}

/**
 * Reserves a moved child’s branch in its parent’s repository as it starts, at its snapshot (the design’s “On another
 * computer”): a name is unique only in its conversation, so one taken by then is refused now, not at the end of its run.
 * @param {{ repo: string, branch: string, base: string, git: Git }} o
 */
export async function reserveBranch({ repo, branch, base, git }) {
  if ((await git(repo, ['update-ref', `refs/heads/${branch}`, base, ''])).code !== 0) throw new Error(`there’s a branch ${branch} there already`);
}

/** Gives a reserved name back, if its branch still points at the snapshot. @param {{ repo: string, branch: string, base: string, git: Git }} o */
export async function releaseBranch({ repo, branch, base, git }) {
  await git(repo, ['update-ref', '-d', `refs/heads/${branch}`, base]);
}

/**
 * The child’s branch, from a bundle, into its parent’s repository under the name reserved for it as it started, and its
 * snapshot let go. A branch someone moved off the snapshot since is never moved again: the child’s is refused, and its work
 * stays where it is. `keep` keeps the snapshot, which another child still works from.
 * @param {{ repo: string, bundle: string, branch: string, name: string, base: string, keep?: boolean, git: Git }} o
 */
export async function takeBranch({ repo, bundle, branch, name, base, keep = false, git }) {
  const ref = `refs/heads/${branch}`;
  // Fetched under a ref of Postbox’s own, then the branch moved on only if it’s still at the snapshot.
  const incoming = `refs/postbox/incoming/${name}-${base}`;
  try {
    const commit = await fetchBundle({ repo, bundle, ref, to: incoming, git });
    if ((await git(repo, ['update-ref', ref, commit, base])).code !== 0)
      throw new Error(`the branch ${branch} moved on since the child started, so Postbox didn’t move it again`);
  } finally {
    await git(repo, ['update-ref', '-d', incoming]);
  }
  if (!keep) await dropSnapshot({ repo, base, git });
}
