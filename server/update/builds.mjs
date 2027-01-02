// ~/.postbox-builds: the builds updates unpacked, and which of them each installed copy runs now
// (designs/architecture/live-update.md, “Who can write to ~/.postbox-builds/” and “How it’s installed”). It decides
// which code runs, so it’s refused when it’s a link, or when another account owns it or can write to it.

import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { buildInfo } from '../build-info.mjs';
import { runGit } from '../remote/host/git-run.mjs';
import { sync } from './before-update.mjs';

/** Always in the home folder, whatever POSTBOX_HOME says. */
export const buildsFolder = (home = homedir()) => join(home, '.postbox-builds');

/** What lstat says, or null with nothing there. @param {string} path */
const statOf = (path) => lstatSync(path, { throwIfNoEntry: false }) ?? null;

/** Why Postbox won’t run what’s in the folder, or null. One that doesn’t exist is fine. @param {string} builds @returns {string | null} */
export function refusedFolder(builds) {
  const stat = statOf(builds);
  if (!stat) return null;
  if (!stat.isDirectory()) return `${builds} isn’t a folder of its own, or is a link`;
  if (process.getuid && stat.uid !== process.getuid()) return `another account owns ${builds}`;
  if (stat.mode & 0o022) return `other accounts can write to ${builds}`;
  return null;
}

/** Whether a path is a build: a folder right in the builds folder, no link, with Postbox’s command and version. @param {string} builds @param {unknown} folder @returns {folder is string} */
export function isBuild(builds, folder) {
  if (typeof folder !== 'string' || join(builds, basename(folder)) !== folder || dirname(folder) !== builds) return false;
  return Boolean(statOf(folder)?.isDirectory()) && ['package.json', join('bin', 'postbox.mjs')].every((file) => existsSync(join(folder, file)));
}

/** Marks the build that runs as used now, so it isn’t cleared as an old one. The installed copy isn’t a build. @param {string} builds @param {string} root */
export function markUsed(builds, root) {
  const folder = join(builds, basename(root));
  if (isBuild(builds, folder) && realpathSync(folder) === realpathSync(root)) utimesSync(folder, new Date(), new Date());
}

/**
 * The installed copy, as a record names it: its real path, its version and its commit.
 * @typedef {{ root: string, version: string, commit: string | null }} Installed
 */

/** @param {string} root @returns {Installed} */
export const installedCopy = (root) => ({ root: realpathSync(root), ...buildInfo({ root }) });

/** @param {string} builds @param {Installed} installed */
export const recordOf = (builds, { root }) => join(builds, `${createHash('sha256').update(root).digest('hex').slice(0, 16)}.json`);

/** For git to ask no other repository for what this one lacks: the clone’s config can name a program for that. */
export const LOCAL = { env: { GIT_ALLOW_PROTOCOL: 'none' } };

/** Whether a clone’s files are the ones its commit has. An installed package isn’t a clone. @param {string} root */
export async function unchanged(root) {
  if (!existsSync(join(root, '.git'))) return true;
  const { code, stdout } = await runGit(root, ['status', '--porcelain', '--untracked-files=no'], LOCAL);
  return code === 0 && stdout === '';
}

/** What the record says, or null with none, or none that says anything. @param {string} builds @param {Installed} installed */
function readRecord(builds, installed) {
  try {
    return JSON.parse(readFileSync(recordOf(builds, installed), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The build the installed copy moved to, or null with none. It fits while the installed copy is the one it was recorded
 * for: once the person has installed, pulled or changed something, it doesn’t.
 * @param {string} builds @param {Installed} installed @returns {Promise<{ build: string, fits: boolean, of: Installed } | null>}  of: the copy as it was then
 */
export async function recordedBuild(builds, installed) {
  const record = readRecord(builds, installed);
  if (record?.root !== installed.root || !isBuild(builds, record.build)) return null;
  const same = record.version === installed.version && record.commit === installed.commit;
  return { build: record.build, fits: same && (await unchanged(installed.root)), of: { root: record.root, version: record.version, commit: record.commit } };
}

/**
 * Records, synced, that the installed copy runs this build from now on, or itself again. A record that says so already
 * isn’t written, so going back to it needs no space and no permission.
 * @param {string} builds @param {Installed} installed @param {string | null} build
 */
export function recordBuild(builds, installed, build) {
  const path = recordOf(builds, installed);
  const text = build === null ? null : JSON.stringify({ ...installed, build });
  if ((existsSync(path) ? readFileSync(path, 'utf8') : null) === text) return;
  if (text === null) rmSync(path);
  else {
    mkdirSync(builds, { recursive: true, mode: 0o700 });
    writeFileSync(`${path}.new`, text, { mode: 0o600 });
    sync(`${path}.new`);
    renameSync(`${path}.new`, path);
  }
  sync(builds);
}
