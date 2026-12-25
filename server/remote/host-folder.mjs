// Where an agent on a host works (#120): its project’s folder there, else one of its own.

import { memoryFolderName } from '../../shared/memory-folders.mjs';

/**
 * An agent’s working folder on a host whose project names none: `~/postbox-work/agent.<persona id>`. The dot keeps it
 * apart from a folder named by handle, since no handle has one (#1921; designs/architecture/remote-hosts.md, “The
 * adapters stay; only the process moves”).
 * @param {string} home  the daemon’s home folder, from its welcome @param {{ id: string }} persona
 */
export const defaultHostFolder = (home, persona) => `${home === '/' ? '' : home}/postbox-work/agent.${memoryFolderName(persona.id)}`;

/**
 * The folder an agent works in on its host. A temporary agent’s is its own copy of its parent’s, or its parent’s, which its
 * record holds (server/children.mjs). @param {any} persona @param {any} project @param {string} hostId @param {string} home
 */
export const hostFolder = (persona, project, hostId, home) =>
  (persona.child ? persona.folder : project?.hostFolders?.[hostId]) || defaultHostFolder(home, persona);
