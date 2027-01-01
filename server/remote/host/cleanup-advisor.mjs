// An advisor’s ask on this host (server/child-advisor.mjs, #2458): a new, empty folder of its own under ~/postbox-work,
// named for its turn, which the daemon makes as the turn starts (daemon-start.mjs’s workFolder) and removes as it ends.
// An agent’s prompt then has nothing of the host’s other folders beside it, as an ask on the laptop runs in a temporary
// folder of its own (server/model-try.mjs).

import { promises as fsp } from 'node:fs';
import { TURN_FILES } from '../../../shared/remote-protocol.mjs';
import { lstat, readJson } from './cleanup-files.mjs';

/** @typedef {import('./cleanup-files.mjs').Cleanup} Cleanup */

/** The folder an advisor’s ask runs in. @param {string} home @param {string} turn  a turn ID, a plain name */
export const advisorFolder = (home, turn) => `${home === '/' ? '' : home}/postbox-work/.advisor.${turn}`;

/**
 * Removes the folder an advisor’s turn ran in, if its start named its own (start.json’s folder) and it’s a real folder,
 * not a link to somewhere else. Any other turn’s folder, the project’s or an agent’s, is never touched.
 * @param {Cleanup} cl @param {string} turn @param {string} dir  the turn folder
 */
export async function dropAdvisorFolder(cl, turn, dir) {
  const own = advisorFolder(cl.home, turn);
  if ((await readJson(cl, `${dir}/${TURN_FILES.start}`))?.folder !== own) return;
  if ((await lstat(own))?.isDirectory()) await fsp.rm(own, { recursive: true, force: true });
}
