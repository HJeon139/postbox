// A release’s package, unpacked into a build of its own in ~/.postbox-builds (designs/architecture/live-update.md,
// “Unpacking”). npm isn’t run, so no script of the package is. The build has its name only once it’s whole and synced.

import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { sync } from './before-update.mjs';
import { isBuild, refusedFolder } from './builds.mjs';
import { notUnpacked, packageFiles } from './package-files.mjs';

/** How many files are written at once: a sync waits on the disk, and Node has four threads for that. */
const WRITERS = 4;
const UNUSED_MS = 7 * 86_400_000;
/** A Node version a package asks for at least, which is how Postbox has always said it. */
const AT_LEAST = /^>=\s*(\d+)(?:\.(\d+))?(?:\.(\d+))?$/;
const PACKAGE_NAME = /^[a-z0-9][a-z0-9._-]*$/;

/** Throws when the package needs a newer Node than this. Another way of asking is left to the start, which can go back. @param {unknown} asks */
function checkNode(asks) {
  const least = AT_LEAST.exec(String(asks ?? ''))
    ?.slice(1)
    .map((n) => Number(n ?? 0));
  if (!least) return;
  const own = process.versions.node.split('.').map(Number);
  const first = least.findIndex((n, i) => n !== own[i]);
  if (first !== -1 && least[first] > own[first])
    throw Object.assign(new Error(`It needs Node ${least.join('.')} or newer, and this is Node ${process.versions.node}.`), { code: 'NODE' });
}

/** Where a package is that the copy at `root` uses, or null. @param {string} root @param {string} name */
function installedAt(root, name) {
  for (let folder = root; ; folder = dirname(folder)) {
    try {
      const at = realpathSync(join(folder, 'node_modules', name));
      if (statSync(join(at, 'package.json')).isFile()) return at;
    } catch {} // not in this folder
    if (dirname(folder) === folder) return null;
  }
}

/** Links the optional packages to where the running copy has them. @param {string} folder @param {string} root @param {Record<string, string>} wanted */
function linkOptional(folder, root, wanted) {
  for (const name of Object.keys(wanted).filter((n) => PACKAGE_NAME.test(n))) {
    const at = installedAt(root, name);
    if (!at) continue;
    mkdirSync(join(folder, 'node_modules'), { recursive: true });
    symlinkSync(at, join(folder, 'node_modules', name), 'dir');
  }
}

/** Writes a file and syncs it. @param {string} to @param {Buffer} bytes @param {number} mode */
async function writeSynced(to, bytes, mode) {
  const file = await open(to, 'wx', mode);
  try {
    await file.writeFile(bytes);
    await file.sync();
  } finally {
    await file.close();
  }
}

/** Writes the files, a few at a time, while Postbox goes on. Gives the folders they’re in. @param {string} folder @param {import('./package-files.mjs').PackedFile[]} files */
async function write(folder, files) {
  const folders = new Set([folder]);
  for (const { path } of files) for (let at = dirname(join(folder, path)); at !== folder; at = dirname(at)) folders.add(at);
  for (const at of folders) mkdirSync(at, { recursive: true });
  const left = files.values();
  const writer = async () => {
    for (const { path, bytes, runs } of left) await writeSynced(join(folder, path), bytes, runs ? 0o755 : 0o644);
  };
  await Promise.all(Array.from({ length: WRITERS }, writer));
  return folders;
}

/**
 * Unpacks a package whose bytes are the release’s, and gives its folder. Throws with nothing left behind.
 * @param {Buffer} bytes @param {{ release: import('./release.mjs').Release, builds: string, root: string }} o
 *   root: the copy that runs now, whose optional packages the build uses too
 */
export async function unpackBuild(bytes, { release, builds, root }) {
  const refused = refusedFolder(builds);
  if (refused) throw new Error(refused);
  mkdirSync(builds, { recursive: true, mode: 0o700 });
  const files = await packageFiles(bytes);
  const own = files.find((f) => f.path === 'package.json');
  const said = own ? JSON.parse(own.bytes.toString('utf8')) : {};
  if (said.version !== release.version || !files.some((f) => f.path === 'bin/postbox.mjs'))
    throw notUnpacked('The package isn’t the version it was signed as.');
  checkNode(said.engines?.node);
  const folder = join(builds, `postbox-${release.version}-${release.sha256.slice(0, 12)}`);
  const part = `${folder}.part`;
  rmSync(part, { recursive: true, force: true });
  try {
    mkdirSync(part, { mode: 0o700 });
    const folders = await write(part, files);
    linkOptional(part, root, said.optionalDependencies ?? {});
    for (const at of folders) sync(at);
    rmSync(folder, { recursive: true, force: true });
    renameSync(part, folder);
    sync(builds);
  } catch (e) {
    rmSync(part, { recursive: true, force: true });
    throw e;
  }
  return folder;
}

/**
 * Deletes the builds no Postbox has used for a week, and halves a stopped update left. Never one that runs, or that an
 * installed copy moved to: that copy may be too old for the data folder’s format. @param {string} builds @param {...string} running
 */
export function clearBuilds(builds, ...running) {
  const names = readdirSync(builds);
  const kept = new Set(running.map((folder) => basename(folder)));
  for (const name of names.filter((n) => n.endsWith('.json'))) {
    try {
      kept.add(basename(JSON.parse(readFileSync(join(builds, name), 'utf8')).build));
    } catch {
      return; // a record that can’t be read might name any of them
    }
  }
  for (const name of names.filter((n) => n.startsWith('postbox-'))) {
    const folder = join(builds, name);
    const old = Date.now() - lstatSync(folder).mtimeMs > UNUSED_MS;
    if (old && !kept.has(name) && (name.endsWith('.part') || isBuild(builds, folder))) rmSync(folder, { recursive: true, force: true });
  }
}
