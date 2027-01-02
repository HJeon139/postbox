// Where a temporary agent’s files are (#1614; designs/architecture/child-sessions.md, “Its files” and “On a host”): its
// copy of its parent’s folder is made and closed where its parent works, here or by the daemon of its parent’s host, or on
// another computer its parent names, with the folder moved there and its branch back (child-move.mjs, #2592).

import { realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { CHILD_PLACES } from '../shared/remote-protocol-place.mjs';
import { childrenRootFor } from './adapters/agent-worktree.mjs';
import { workFolder } from './adapters/folder.mjs';
import { children } from './child-grants.mjs';
import { closeElsewhere, dropElsewhere, openElsewhere } from './child-move.mjs';
import { ignoredOf } from './remote/host/child-ignored.mjs';
import { keptDir } from './remote/host/child-keep.mjs';
import { closePlace, dropPlace, openPlace } from './remote/host/child-place.mjs';
import { hostFolder } from './remote/host-folder.mjs';
import { askPlace } from './remote/hosts-places.mjs';
import { hostOf } from './remote/placement.mjs';
import { inPostboxWords } from './remote/start-failure.mjs';

/** @typedef {import('./remote/host/child-place.mjs').Place} Place */

/** How long a start waits for a host to say which of a task’s paths git ignores: past it, none is kept, as before. */
export const IGNORED_WAIT_MS = 5000;

/** What a folder’s look-up on a host that failed didn’t do, and what to do then. */
const NO_FOLDER = Object.freeze({ so: 'Postbox couldn’t find the agent’s folder there', andThen: 'start the agent again' });

/**
 * The folder an agent works in, where it runs. A host’s failure goes on in Postbox’s words, since start_agent’s
 * refusal quotes it (#732). @param {any} rt @param {any} persona @param {any} project @returns {Promise<string | null>}
 */
export async function folderAt(rt, persona, project) {
  const hostId = hostOf(persona);
  if (!hostId) return workFolder(rt.adapters.get(persona.backend), persona, project);
  const welcome = await rt.remote.hosts.ensureWelcome(hostId).catch((/** @type {any} */ e) => {
    throw inPostboxWords(e, rt.s.hosts?.[hostId]?.name ?? 'the host', NO_FOLDER);
  });
  return hostFolder(persona, project, hostId, welcome.home);
}

/** This computer’s folder of children’s worktrees. @param {any} rt */
export const childrenHere = (rt) => childrenRootFor(rt.config.workRoot);

/**
 * Whether a child other than `self` still works from the same snapshot of the same parent’s repository, whose ref then
 * stays (the design’s seventh security rule). @param {any} rt @param {import('./child-move.mjs').From} back
 * @param {string | null} self  the persona of the child that’s going, if it has one yet
 */
export function snapshotInUse(rt, back, self) {
  return children(rt).some(({ persona }) => {
    const b = persona.child.back;
    return persona.id !== self && b && b.hostId === back.hostId && b.repo === back.repo && b.base === back.base;
  });
}

/** What moving a folder between computers needs. @param {any} rt @param {string | null} [self] @returns {import('./child-move.mjs').Ends} */
const endsOf = (rt, self = null) => ({ hosts: rt.remote.hosts, root: childrenHere(rt), inUse: (back) => snapshotInUse(rt, back, self) });

/**
 * The child’s worktree on another computer than its parent’s (`at`, its parent as it would be there), with its parent’s
 * folder moved there, and where its branch goes back to. @param {any} rt @param {any} parent @param {any} at
 * @param {{ folder: string, name: string, branch: string }} o @returns {Promise<{ place: Place, back: import('./child-move.mjs').From }>}
 */
export async function moveTo(rt, parent, at, { folder, name, branch }) {
  const moved = await openElsewhere(endsOf(rt), { from: hostOf(parent), to: hostOf(at), folder, name, branch });
  // Here, the worktree is under this computer’s children’s folder as it really is (openFromBundle); on a host, its own.
  const root = hostOf(at) ? null : await realpath(childrenHere(rt));
  if (!asAsked(moved.place, name, branch, root)) throw new Error('the other computer answered with another folder or branch than Postbox asked for');
  return moved;
}

/**
 * Whether the worktree a computer says it made is the one Postbox asked for: under `root` when that’s given, else under
 * a host’s folder of children. @param {Place} place @param {string} name @param {string} branch @param {string | null} [root]
 */
export const asAsked = (place, name, branch, root = null) =>
  place.branch === branch &&
  (root ? place.dir === join(root, name) : place.dir.endsWith(`/${CHILD_PLACES}/${name}`)) &&
  (place.folder === place.dir || place.folder.startsWith(`${place.dir}/`));

/**
 * The child’s worktree, named `name`, on a new branch from what `folder` holds; null where there’s none to make.
 * @param {any} rt @param {any} parent  its persona @param {{ folder: string, name: string, branch: string }} o @returns {Promise<Place | null>}
 */
export async function openAt(rt, parent, { folder, name, branch }) {
  const hostId = hostOf(parent);
  if (hostId) {
    const { place = null } = await askPlace(rt.remote.hosts, hostId, { do: 'open', folder, name, branch });
    if (place && !asAsked(place, name, branch)) throw new Error('the host answered with another folder or branch than Postbox asked for');
    return place;
  }
  return openPlace({ folder, dir: join(childrenHere(rt), name), branch });
}

/**
 * Those of `paths` git ignores where the child’s copy is and its parent’s folder has, so its task keeps them its
 * parent’s (designs/architecture/child-sessions.md, “An ignored input”): here, or asked of its parent’s host. A host
 * names only paths it was asked about.
 * None when it can’t say, as a daemon from before the ask can’t, or doesn’t within IGNORED_WAIT_MS: then each becomes
 * the copy’s, as before, and the child still starts. None for a child on another computer than its parent (`back`),
 * without asking: it reads only its copy.
 * @param {any} rt @param {any} parent  its persona @param {Place} place @param {string[]} paths @param {object | null} [back]
 * @returns {Promise<string[]>}
 */
export async function ignoredAt(rt, parent, place, paths, back = null) {
  if (!paths.length || back) return [];
  const hostId = hostOf(parent);
  if (!hostId) return ignoredOf(place, paths);
  try {
    const { ignored } = await askPlace(rt.remote.hosts, hostId, { do: 'ignored', place, paths }, { waitMs: IGNORED_WAIT_MS });
    return (ignored ?? []).filter((/** @type {string} */ path) => paths.includes(path));
  } catch {
    return []; // it can’t say, so its paths are rewritten into the copy, as a child’s always were before
  }
}

/**
 * What a close whose host stayed out of reach didn’t do, and what to do then: the child is done, so nothing is tried
 * again. Its parent is told which folder there to look in (child-work-text.mjs).
 */
const NOT_CLOSED = Object.freeze({ so: 'Postbox stopped waiting for it', andThen: 'get the agent’s work from that host', retries: false });

/**
 * The child is done: what it left is on its branch. A host that can’t be reached leaves the worktree, and `why` says so.
 * @param {any} rt @param {any} persona  the child’s @param {string} message @returns {ReturnType<typeof closePlace>}
 */
export async function closeAt(rt, persona, message) {
  const { place, back } = persona.child;
  const hostId = hostOf(persona);
  if (back) return closeElsewhere(endsOf(rt, persona.id), { at: hostId, place, back, message });
  if (!hostId) return closePlace(place, { message });
  try {
    const { left } = await askPlace(rt.remote.hosts, hostId, { do: 'close', place, message }, { after: NOT_CLOSED });
    if (!left || (left.branch !== null && left.branch !== place.branch)) throw new Error('the host answered with another branch than its own');
    // Its kept folder is the one beside its own worktree there, or Postbox would name the parent another path (#2594).
    if (left.kept && left.kept.dir !== keptDir(place.dir)) throw new Error('the host answered with another kept folder than its own');
    return left;
  } catch (e) {
    return { branch: place.branch, files: [], more: 0, why: /** @type {Error} */ (e).message };
  }
}

/**
 * Takes away a worktree whose child never started: on another computer with `back`, which lets its parent’s snapshot go.
 * @param {any} rt @param {any} parent @param {Place} place @param {any} [back] @param {any} [at]  its parent as it would be there
 */
export async function dropAt(rt, parent, place, back = null, at = parent) {
  if (back) return dropElsewhere(endsOf(rt), { at: hostOf(at), place, back });
  const hostId = hostOf(parent);
  if (hostId) await askPlace(rt.remote.hosts, hostId, { do: 'drop', place });
  else await dropPlace(place);
}
