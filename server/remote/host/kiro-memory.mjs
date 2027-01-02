// Turns Kiro’s memory off in a Kiro home Postbox owns before each turn, keeping its other settings, since kiro-cli
// 2.34.1 has no flag or variable to set it for one run (#479; designs/backends.md, “The Kiro CLI”). Here, so the host’s
// daemon runs the same code.

import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/** What Kiro’s own `kiro-cli settings memory.mode disabled` writes, one flat key per setting, with reflection too. */
const OFF = Object.freeze({ 'memory.mode': 'disabled', 'memory.reflection': false });

/**
 * Turns memory off in a Kiro home Postbox owns. A settings file that isn’t a JSON object is replaced, since Kiro couldn’t
 * read it either (it refuses an array: “expected a map”). Written through a temporary file of the turn’s own, so two turns
 * starting together never read half of one or rename each other’s, and only the owner can read it, as Kiro writes it.
 * @param {string} home
 */
export async function kiroMemoryOff(home) {
  const dir = join(home, 'settings');
  const file = join(dir, 'cli.json');
  try {
    // A link in place of settings/ or cli.json could lead the write into the person’s own Kiro settings. The folder
    // is checked first, so even reading cli.json stays in the home Postbox owns.
    await refuseSymlink(dir);
    await refuseSymlink(file);
    const now = await settingsIn(file);
    if (Object.entries(OFF).every(([k, v]) => now[k] === v)) return;
    // Only you can read the folders it makes: on a host it may be the first to make the persona’s home (#479).
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temp = `${file}.${randomUUID()}.tmp`;
    await writeFile(temp, `${JSON.stringify({ ...now, ...OFF }, null, 2)}\n`, { mode: 0o600 });
    await rename(temp, file);
  } catch (e) {
    // By its code, as an agent’s folder is (adapters/folder.mjs): Node’s own message goes to no agent (#732). A refusal of
    // Postbox’s own, a link in the way, has no code and is said as it is.
    const why = /** @type {any} */ (e).code ?? /** @type {Error} */ (e).message;
    throw new Error(`Postbox couldn’t turn Kiro’s memory off in ${file} (${why}), so the turn didn’t start. Check that the folder is yours and writable.`);
  }
}

/** @param {string} path */
async function refuseSymlink(path) {
  const entry = await lstat(path).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (entry?.isSymbolicLink())
    throw new Error(`The isolated settings path ${path} is a symbolic link. Use a regular directory and file inside the persona’s Kiro home.`);
}

/** A Kiro settings file’s keys: none when it’s missing, or isn’t a JSON object. @param {string} file */
async function settingsIn(file) {
  try {
    const read = JSON.parse(await readFile(file, 'utf8'));
    return read && typeof read === 'object' && !Array.isArray(read) ? read : {};
  } catch (e) {
    if (/** @type {any} */ (e).code === 'ENOENT' || e instanceof SyntaxError) return {};
    throw e;
  }
}
