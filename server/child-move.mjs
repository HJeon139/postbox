// A temporary agent’s folder on another computer than its parent’s (#2592; designs/architecture/child-sessions.md, “On
// another computer”). Each end is this computer (null) or a host, by its id. The parent’s end takes the snapshot and
// bundles what the child’s end lacks; the bundle moves a chunk at a time (remote/transfers.mjs), through this computer
// when both ends are hosts, since a host has no link to another; the child’s end makes its worktree from its cache. At
// the child’s end its branch comes back the same way, and is fetched into its parent’s repository.

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bundleBranch,
  bundleSnapshot,
  cacheFor,
  dropBranch,
  dropSnapshot,
  gitFloor,
  HISTORY_TIMEOUT_MS,
  haveIn,
  openFromBundle,
  projectKey,
  refuseShallow,
  releaseBranch,
  reserveBranch,
  settingsOf,
  takeBranch,
} from './remote/host/child-bundle.mjs';
import { keptDir } from './remote/host/child-keep.mjs';
import { closePlace, dropPlace, takeSnapshot } from './remote/host/child-place.mjs';
import { gitTimeoutFor, runGit } from './remote/host/git-run.mjs';
import { askPlace } from './remote/hosts-places.mjs';
import { endFile, receiveFile, sendFile } from './remote/transfers.mjs';

/** @typedef {import('./remote/host/child-place.mjs').Place} Place @typedef {import('./remote/transfers.mjs').Sent} Sent */
/**
 * @typedef {{ hosts: any, root: string, git?: import('./remote/host/child-place.mjs').Git, inUse?: (back: From) => boolean }} Ends
 *   hosts: the host manager; root: this computer’s children’s folder; inUse: whether another child still works from the
 *   same snapshot, whose ref then stays
 * @typedef {{ hostId: string | null, repo: string, name: string, base: string }} From  the parent’s end: its computer, its
 *   repository, and the name and commit its snapshot is kept under there
 */

/** How long a host gets for an ask that bundles, fetches or checks out history: git’s own limit for it, and as long again for a lost link. */
const LONG = { waitMs: 2 * HISTORY_TIMEOUT_MS };
/**
 * How long a close waits for a host that’s away to give back a child’s branch, or take it: as long as a host keeps a
 * bundle by default (logRetention, 7 days), so a laptop closed overnight loses no branch. Postbox stopping in between
 * leaves the child, and the next start closes it again (child-close.mjs).
 */
const BRING_BACK = { waitMs: 7 * 24 * 3_600_000 };
/** What a branch whose parent’s host stayed out of reach didn’t do, and what to do then: the child is done, so nothing is tried again. */
const NOT_TAKEN = Object.freeze({ so: 'Postbox stopped waiting for it', andThen: 'copy the agent’s branch over from where it stays', retries: false });

/** git as Postbox runs it (git-run.mjs). @type {import('./remote/host/child-place.mjs').Git} */
const defaultGit = (cwd, args, o) => runGit(cwd, args, { ...gitTimeoutFor(args), ...o });

/** A bundle on its way: a file on this computer, or a transfer a host recorded. @typedef {{ path: string } | { hostId: string, sent: Sent }} Bundle */

/** A folder of this computer’s own for bundles on their way, removed after `fn`. @template T @param {(dir: string) => Promise<T>} fn */
async function scratch(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'postbox-move-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Takes a bundle to `to`: a file there for this computer, or a transfer on that host. One a host recorded comes here
 * first, and the host is told it may drop it. @param {Ends} e @param {Bundle} b @param {string | null} to @param {string} dir
 * @returns {Promise<{ path: string } | { transfer: string }>}
 */
async function carry(e, b, to, dir) {
  let path = 'path' in b ? b.path : '';
  if (!('path' in b)) {
    path = join(dir, `${b.sent.transfer}.bundle`);
    await receiveFile(e.hosts, b.hostId, b.sent, path);
  }
  if (to === null) return { path };
  return { transfer: (await sendFile(e.hosts, to, path)).transfer };
}

/**
 * Makes the child’s worktree on `to` from the snapshot of `folder` on `from`. Its place, and where its branch goes back to.
 * @param {Ends} e @param {{ from: string | null, to: string | null, folder: string, name: string, branch: string }} o
 * @returns {Promise<{ place: Place, back: From }>}
 */
export function openElsewhere(e, { from, to, folder, name, branch }) {
  const git = e.git ?? defaultGit;
  return scratch(async (dir) => {
    const snap = from ? (await askPlace(e.hosts, from, { do: 'snapshot', folder, name, branch })).snap : await localSnapshot(git, folder, branch);
    if (!snap) throw new Error(`${folder} isn’t in a git repository with a commit, so it can’t go to another computer`);
    const back = { hostId: from, repo: snap.repo, name, base: snap.base };
    try {
      return { place: await arriveThere(e, git, dir, { from, to, snap, name, branch }), back };
    } catch (err) {
      // Nothing started: its parent’s snapshot goes, as for one dropped before it starts.
      await takeBack(e, git, back, null, branch).catch(() => {});
      throw err;
    }
  });
}

/**
 * Bundles what `to` lacks of the snapshot on `from`, carries it there, and makes the child’s worktree from it. Each
 * transfer on a host is dropped as soon as it’s done with, whether or not it all worked.
 * @param {Ends} e @param {any} git @param {string} dir @param {{ from: string | null, to: string | null, snap: any, name: string, branch: string }} o
 * @returns {Promise<Place>}
 */
async function arriveThere(e, git, dir, { from, to, snap, name, branch }) {
  const { key, base, prefix, settings, repos, without } = snap;
  if (!to) await gitFloor(git, tmpdir()); // the snapshot comes here, through git’s checks, before the children’s folder may be there
  const have = to ? (await askPlace(e.hosts, to, { do: 'have', key })).have : await haveIn(await cacheFor(e.root, key, git), git);
  /** @type {Bundle | null} */
  let bundle = null;
  if (from) {
    const sent = (await askPlace(e.hosts, from, { do: 'bundle', repo: snap.repo, name, base, have }, LONG)).bundle;
    bundle = sent ? { hostId: from, sent } : null;
  } else {
    const path = join(dir, 'snapshot.bundle');
    bundle = (await bundleSnapshot({ repo: snap.repo, name, base, have, out: path, git })) ? { path } : null;
  }
  /** @type {{ path: string } | { transfer: string } | null} */
  let there = null;
  try {
    there = bundle ? await carry(e, bundle, to, dir) : null;
  } finally {
    if (bundle && 'sent' in bundle) endFile(e.hosts, bundle.hostId, bundle.sent.transfer);
  }
  // A child here never takes rules from a file a host sends: it has only the grants Postbox records for its parent on this
  // computer (the design’s sixth security rule).
  const rules = from && !to ? [] : settings;
  const arrive = { name, branch, key, base, prefix, settings: rules, repos, ...(without?.length ? { without } : {}) };
  if (!to) {
    const cache = await cacheFor(e.root, key, git);
    // Here, from a host: none of the folders a harness loads a setup from (the design’s sixth security rule).
    const noSetups = Boolean(from);
    return openFromBundle({ ...arrive, cache, bundle: there && 'path' in there ? there.path : null, dir: join(e.root, name), noSetups, git });
  }
  const transfer = there && 'transfer' in there ? there.transfer : undefined;
  try {
    return (await askPlace(e.hosts, to, { do: 'arrive', ...arrive, ...(transfer ? { transfer } : {}) }, LONG)).place;
  } finally {
    if (transfer) endFile(e.hosts, to, transfer);
  }
}

/** This computer’s snapshot of a folder, with the child’s branch reserved at it, as a host’s `snapshot` answers. @param {any} git @param {string} folder @param {string} branch */
async function localSnapshot(git, folder, branch) {
  const top = await git(folder, ['rev-parse', '--show-toplevel']);
  if (top.code === 0) await refuseShallow(git, top.stdout.trim());
  await gitFloor(git, folder); // its branch comes back here, through git’s checks
  const snap = await takeSnapshot(folder, git);
  if (!snap) return null;
  const { repo, prefix, base, nested, repos } = snap;
  await reserveBranch({ repo, branch, base, git });
  return { repo, prefix, base, key: await projectKey(git, repo, base), repos, settings: await settingsOf(repo, prefix), without: nested.slice(0, 50) };
}

/**
 * The child is done on `at`: what it left is committed to its branch, which goes back to its parent’s repository as the
 * same branch. If its branch can’t go back, it stays in the cache on `at`, and `why` says where.
 * @param {Ends} e @param {{ at: string | null, place: Place, back: From, message: string }} o
 * @returns {Promise<{ branch: string | null, files: string[], more: number, kept?: import('./remote/host/child-keep.mjs').Kept, why?: string }>}
 */
export function closeElsewhere(e, { at, place, back, message }) {
  const git = e.git ?? defaultGit;
  return scratch(async (dir) => {
    /** @type {{ branch: string | null, files: string[], more: number, kept?: import('./remote/host/child-keep.mjs').Kept, why?: string }} */
    let left;
    /** @type {Bundle | null} */
    let bundle = null;
    if (at) {
      const answer = await askPlace(e.hosts, at, { do: 'close', place, message, back: true }, BRING_BACK);
      bundle = answer.bundle ? { hostId: at, sent: answer.bundle } : null;
      left = hostsLeft(answer.left, place);
    } else {
      left = await closePlace(place, { message, git });
      const path = join(dir, 'branch.bundle');
      if (!left.why && (await bundleBranch({ cache: place.repo, branch: left.branch, base: place.base, out: path, git }))) bundle = { path };
    }
    // Its work stays where it is, and the result says where; nothing here waits on its snapshot any more.
    if (left.why) {
      if (bundle && 'sent' in bundle) endFile(e.hosts, bundle.hostId, bundle.sent.transfer); // nothing comes of it
      await takeBack(e, git, back, null, place.branch, NOT_TAKEN).catch(() => {});
      return left;
    }
    try {
      await takeBack(e, git, back, left.branch && bundle ? await carry(e, bundle, back.hostId, dir) : null, place.branch, NOT_TAKEN);
    } catch (err) {
      const where = at ? 'its host’s' : 'this computer’s';
      return {
        ...left,
        why: `its branch couldn’t come back, so it stays in ${place.repo}, ${where} copy of the project: ${/** @type {Error} */ (err).message}`,
      };
    } finally {
      if (bundle && 'sent' in bundle) endFile(e.hosts, bundle.hostId, bundle.sent.transfer);
    }
    if (at) await askPlace(e.hosts, at, { do: 'taken', place });
    else await dropBranch({ cache: place.repo, branch: place.branch, git });
    return left;
  });
}

/**
 * What a host answered a close with, checked as closeAt checks a host’s: an answer, on its own branch, with its kept
 * folder the one beside its own worktree there, or Postbox would name the parent another path (#2594).
 * @param {any} left @param {Place} place
 */
function hostsLeft(left, place) {
  const refused = (/** @type {string} */ why) => ({ branch: place.branch, files: [], more: 0, why });
  if (!left || (left.branch !== null && left.branch !== place.branch)) return refused('the host answered with another branch than its own');
  if (left.kept && left.kept.dir !== keptDir(place.dir)) return refused('the host answered with another kept folder than its own');
  return left;
}

/**
 * Fetches the child’s branch into its parent’s repository from the bundle that came, and lets the snapshot go; with no
 * bundle, only lets it go. `after` says what a host out of reach didn’t do, and what to do then: askPlace’s own by
 * default, for a child that never started and so has no branch.
 * @param {Ends} e @param {any} git @param {From} back @param {{ path: string } | { transfer: string } | null} there @param {string} branch
 * @param {import('./remote/start-failure.mjs').After} [after]
 */
async function takeBack(e, git, back, there, branch, after) {
  const { hostId, repo, name, base } = back;
  const keep = e.inUse?.(back) ?? false; // another child of the same snapshot still works from it
  if (hostId) {
    const transfer = there && 'transfer' in there ? there.transfer : undefined;
    await askPlace(
      e.hosts,
      hostId,
      { do: 'take', repo, name, base, branch, ...(transfer ? { transfer } : {}), ...(keep ? { keep } : {}) },
      { ...BRING_BACK, after },
    );
    if (transfer) endFile(e.hosts, hostId, transfer);
  } else if (there && 'path' in there) await takeBranch({ repo, bundle: there.path, branch, name, base, keep, git });
  else {
    await releaseBranch({ repo, branch, base, git });
    if (!keep) await dropSnapshot({ repo, base, git });
  }
}

/**
 * Takes away the worktree of a child that never started, on `at`, and lets its parent’s snapshot go.
 * @param {Ends} e @param {{ at: string | null, place: Place, back: From }} o
 */
export async function dropElsewhere(e, { at, place, back }) {
  const git = e.git ?? defaultGit;
  if (at) await askPlace(e.hosts, at, { do: 'drop', place });
  else await dropPlace(place, { git });
  await takeBack(e, git, back, null, place.branch);
}
