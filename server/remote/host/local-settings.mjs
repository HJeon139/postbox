// The rules saved for a folder in `.claude/settings.local.json`, which git usually ignores, so a temporary agent’s copy of
// its parent’s folder gets them by hand (child-place.mjs, child-bundle.mjs; designs/architecture/child-sessions.md, “Who
// it is, and what it may do”). They’re read and written only through real folders, never a link, as the design’s
// security rules say (“On another computer”, #2592).

import { constants } from 'node:fs';
import { lstat, mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';

/** Where they are, below a folder. */
export const LOCAL_SETTINGS = join('.claude', 'settings.local.json');

/**
 * Whether every step from `top` down to `top/at/.claude/settings.local.json` that’s there is a real folder, and the file,
 * if it’s there, a real file. @param {string} top @param {string} at  a path below it, empty or ending in /
 */
async function noLinks(top, at) {
  const steps = [...at.split('/').filter(Boolean), '.claude', 'settings.local.json'];
  let path = top;
  for (const [i, step] of steps.entries()) {
    path = join(path, step);
    const st = await lstat(path).catch(() => null);
    if (!st) return true; // nothing below what isn’t there
    if (st.isSymbolicLink() || (i < steps.length - 1 ? !st.isDirectory() : !st.isFile())) return false;
  }
  return true;
}

/** The rules saved at `at` below `top`, or null when there are none, or they’re reached through a link. @param {string} top @param {string} at */
export async function readSettings(top, at) {
  if (!(await noLinks(top, at))) return null;
  // Opened without following a link, should one have taken the file’s place since it was looked at. noLinks above
  // already refused a link here: this holds only for one swapped in between the two.
  const fh = await open(join(top, at, LOCAL_SETTINGS), constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null);
  if (!fh) return null;
  try {
    return await fh.readFile('utf8');
  } finally {
    await fh.close();
  }
}

/** Writes them at `at` below `top`, unless a link is on the way. Whether they were written. @param {string} top @param {string} at @param {string} text */
export async function writeSettings(top, at, text) {
  if (!(await noLinks(top, at))) return false;
  await mkdir(join(top, at, '.claude'), { recursive: true });
  if (!(await noLinks(top, at))) return false; // nothing it made can be a link, but look again before the write
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW;
  const fh = await open(join(top, at, LOCAL_SETTINGS), flags, 0o644).catch(() => null);
  if (!fh) return false;
  try {
    await fh.writeFile(text);
  } finally {
    await fh.close();
  }
  return true;
}
