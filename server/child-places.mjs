// Where a temporary agent’s files are (#1614; designs/architecture/child-sessions.md, “Its files” and “On a host”): its
// copy of its parent’s folder is made and closed where its parent works, here or by the daemon of its parent’s host.

import { join } from 'node:path';
import { worktreesRootFor } from './adapters/agent-worktree.mjs';
import { workFolder } from './adapters/folder.mjs';
import { closePlace, dropPlace, openPlace } from './remote/host/child-place.mjs';
import { hostFolder } from './remote/host-folder.mjs';
import { askPlace } from './remote/hosts-places.mjs';
import { hostOf } from './remote/placement.mjs';

/** @typedef {import('./remote/host/child-place.mjs').Place} Place */

/** The folder an agent works in, where it runs. @param {any} rt @param {any} persona @param {any} project @returns {Promise<string | null>} */
export async function folderAt(rt, persona, project) {
  const hostId = hostOf(persona);
  if (!hostId) return workFolder(rt.adapters.get(persona.backend), persona, project);
  return hostFolder(persona, project, hostId, (await rt.remote.hosts.ensureWelcome(hostId)).home);
}

/**
 * The child’s worktree, named `name`, on a new branch from what `folder` holds; null where there’s none to make.
 * @param {any} rt @param {any} parent  its persona @param {{ folder: string, name: string, branch: string }} o @returns {Promise<Place | null>}
 */
export async function openAt(rt, parent, { folder, name, branch }) {
  const hostId = hostOf(parent);
  if (hostId) return (await askPlace(rt.remote.hosts, hostId, { do: 'open', folder, name, branch })).place ?? null;
  return openPlace({ folder, dir: join(worktreesRootFor(rt.config.workRoot), 'children', name), branch });
}

/**
 * The child is done: what it left is on its branch. A host that can’t be reached leaves the worktree, and `why` says so.
 * @param {any} rt @param {any} persona  the child’s @param {string} message @returns {ReturnType<typeof closePlace>}
 */
export async function closeAt(rt, persona, message) {
  const { place } = persona.child;
  const hostId = hostOf(persona);
  if (!hostId) return closePlace(place, { message });
  try {
    return (await askPlace(rt.remote.hosts, hostId, { do: 'close', place, message })).left;
  } catch (e) {
    return { branch: place.branch, files: [], more: 0, why: /** @type {Error} */ (e).message };
  }
}

/** Takes away a worktree whose child never started. @param {any} rt @param {any} parent @param {Place} place */
export async function dropAt(rt, parent, place) {
  const hostId = hostOf(parent);
  if (hostId) await askPlace(rt.remote.hosts, hostId, { do: 'drop', place });
  else await dropPlace(place);
}
