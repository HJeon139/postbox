// The folder an Antigravity child starts in when it works in its parent’s (#1614; designs/architecture/child-sessions.md,
// “A long command”). Antigravity runs one turn at a time in the folder it starts in, so one in its parent’s would keep its
// parent waiting. It’s Postbox’s own, but the child’s commands start there, so a file it meant for its parent’s folder can
// land in it: the folder goes only when it holds no file, and the child’s result names it otherwise.

import { dirname, join } from 'node:path';
import { removeEmpty } from './remote/host/session-record.mjs';

/** Where one starts. @param {string} workRoot @param {string} convId @param {string} name */
export const startFolder = (workRoot, convId, name) => join(dirname(workRoot), 'child-folders', `${convId}-${name}`);

/**
 * Lets go of the folder a child started in, as it leaves: what its parent is told of it, or nothing when it’s gone.
 * @param {string | null | undefined} dir @returns {Promise<string>}
 */
export async function leaveStartFolder(dir) {
  if (!dir) return '';
  try {
    if (await removeEmpty(dir)) return '';
  } catch (e) {
    if (/** @type {any} */ (e).code === 'ENOENT') return ''; // it never started, or it’s a close that was cut short, again
  }
  return `\n\nIt left files outside your folder, in the one its commands start in, which Postbox keeps: ${dir}. Copy what you want from there.`;
}
