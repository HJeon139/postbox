// Where an agent on a host works (#120): its project’s folder there, else one of its own.

import { memoryFolderName } from '../../shared/memory-folders.mjs';

/**
 * An agent’s working folder on a host whose project names none: `~/postbox-work/agent.<persona id>`, the id named as
 * its memory folder is, so a new agent given a deleted one’s handle starts in a folder of its own, not in the old one’s
 * with its leftover instructions (#1921). Folders named by handle from before are left as they are on the host. The
 * dot keeps the two apart: no handle has one (HANDLE), so a folder named by id is never one named by a handle, even
 * a handle that reads as another persona’s id, nor inside one, where the harness would load its instructions too.
 * @param {string} home  the daemon’s home folder, from its welcome @param {{ id: string }} persona
 */
export const defaultHostFolder = (home, persona) => `${home === '/' ? '' : home}/postbox-work/agent.${memoryFolderName(persona.id)}`;

/**
 * The folder an agent works in on its host. A temporary agent’s is its own copy of its parent’s, or its parent’s, which its
 * record holds (server/children.mjs). @param {any} persona @param {any} project @param {string} hostId @param {string} home
 */
export const hostFolder = (persona, project, hostId, home) =>
  (persona.child ? persona.folder : project?.hostFolders?.[hostId]) || defaultHostFolder(home, persona);
