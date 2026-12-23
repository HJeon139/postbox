// The rules saved for a folder in `.claude/settings.local.json`, which git usually ignores, so a temporary agent’s copy of
// its parent’s folder gets them by hand (child-place.mjs, child-bundle.mjs; designs/architecture/child-sessions.md, “Who
// it is, and what it may do”). They’re read and written only through real folders, never a link, as the design’s
// security rules say (“On another computer”, #2592).

import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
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
  return readFile(join(top, at, LOCAL_SETTINGS), 'utf8').catch(() => null);
}

/** Writes them at `at` below `top`, unless a link is on the way. Whether they were written. @param {string} top @param {string} at @param {string} text */
export async function writeSettings(top, at, text) {
  if (!(await noLinks(top, at))) return false;
  await mkdir(join(top, at, '.claude'), { recursive: true });
  if (!(await noLinks(top, at))) return false; // nothing it made can be a link, but look again before the write
  await writeFile(join(top, at, LOCAL_SETTINGS), text);
  return true;
}
