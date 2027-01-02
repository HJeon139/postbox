// Where view_app and card pictures (card-pictures.mjs) keep a picture an agent opens as a file: its own folder.

import { randomUUID } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Saves the picture in the agent’s own folder, under .postbox/view, written atomically. The folder ignores itself in
 * git, so a picture isn’t committed with the person’s work. Returns its path, or null when the agent has no folder, so
 * the image alone goes back. @param {any} rt @param {string} sessionId @param {string} name
 * @param {Buffer} png
 */
export async function save(rt, sessionId, name, png) {
  const [folder] = await rt.assets.agentFolders(sessionId);
  if (!folder) return null;
  const dir = join(folder, '.postbox', 'view');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '.gitignore'), '# view_app’s pictures (Postbox): not part of the project.\n*\n', { flag: 'wx' }).catch((e) => {
    if (e.code !== 'EEXIST') throw e;
  });
  const file = join(dir, name);
  // Its own, as reads at the same time may save one picture.
  const tmp = `${file}.${randomUUID()}.tmp`;
  await writeFile(tmp, png);
  await rename(tmp, file);
  return file;
}
