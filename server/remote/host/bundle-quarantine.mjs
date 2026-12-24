// Where a bundle from another computer is fetched first (#2592; designs/architecture/child-sessions.md, “On another
// computer”, the third security rule): a new bare repository whose config only Postbox writes, which borrows the target
// repository’s objects. The target’s config can name a skip list that git adds to every check, or a URL rewrite that
// fetches another repository in place of the bundle file. Neither is read in the quarantine. Once git’s checks pass,
// the packs it wrote are moved into the target, and only then is the ref set there.

import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gitsReason } from './worktree-state.mjs';

/** @typedef {import('./child-place.mjs').Git} Git */

/** The ref the bundle’s branch is fetched to in the quarantine. */
export const QUARANTINED = 'refs/postbox/quarantined';

/** What a quarantine’s folder is named with, beside the target’s objects. */
const PREFIX = 'postbox-quarantine-';

/** Runs git, and throws with git’s reason when it refuses. @param {Git} git @param {string} cwd @param {string[]} args */
async function must(git, cwd, args) {
  const r = await git(cwd, args, { foreign: true });
  if (r.code !== 0) throw new Error(gitsReason(r));
  return r.stdout.trim();
}

/**
 * Runs `fn` with a quarantine for `repo`, then moves into `repo` the objects `fn` fetched there. A cache Postbox made
 * never lends objects from elsewhere, so one that names other object stores is refused: their objects were never
 * checked. @template T @param {Git} git @param {string} repo @param {boolean} cache
 * @param {(quarantine: string) => Promise<T>} fn @returns {Promise<{ value: T }>}
 */
export async function inQuarantine(git, repo, cache, fn) {
  const objects = await must(git, repo, ['rev-parse', '--path-format=absolute', '--git-path', 'objects']);
  if (cache && ['alternates', 'http-alternates'].some((f) => existsSync(join(objects, 'info', f))))
    throw new Error('the cache names other object stores, which Postbox never makes, so nothing more is fetched into it');
  const format = await must(git, repo, ['rev-parse', '--show-object-format']);
  // A cache is fetched into one bundle at a time, in its queue: a quarantine there now is one a crash left.
  if (cache) await sweep(dirname(objects));
  // Beside the target’s objects, on the same disk, so the packs move in by renaming.
  const q = await mkdtemp(join(dirname(objects), PREFIX));
  try {
    await must(git, q, ['init', '--bare', '--quiet', `--object-format=${format}`]);
    await writeFile(join(q, 'objects', 'info', 'alternates'), `${objects}\n`);
    const value = await fn(q);
    await moveObjects(join(q, 'objects'), objects);
    return { value };
  } finally {
    await rm(q, { recursive: true, force: true });
  }
}

/** Takes away the quarantines a crash left in `dir`. A link is taken away itself, never followed. @param {string} dir */
async function sweep(dir) {
  for (const name of await readdir(dir)) if (name.startsWith(PREFIX)) await rm(join(dir, name), { recursive: true, force: true });
}

/** Moves a quarantine’s packs, each index last, and any loose objects, into `to`. @param {string} from @param {string} to */
async function moveObjects(from, to) {
  const packs = await readdir(join(from, 'pack')).catch(() => /** @type {string[]} */ ([]));
  await mkdir(join(to, 'pack'), { recursive: true });
  // A pack is found by its index, so the index goes in after the pack it names. Only a crash between the two renames
  // could see the other order.
  const order = [...packs.filter((n) => !n.endsWith('.idx')), ...packs.filter((n) => n.endsWith('.idx'))];
  for (const name of order) await rename(join(from, 'pack', name), join(to, 'pack', name));
  for (const dir of await readdir(from)) {
    if (!/^[0-9a-f]{2}$/.test(dir)) continue;
    await mkdir(join(to, dir), { recursive: true });
    for (const name of await readdir(join(from, dir))) await rename(join(from, dir, name), join(to, dir, name));
  }
}
