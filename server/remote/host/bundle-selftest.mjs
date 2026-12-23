// Whether this computer’s git refuses a bundle it should (#2592; designs/architecture/child-sessions.md, “On another
// computer”, the third security rule): a vendor’s build of git can differ from git’s own, so before the first bundle from
// another computer is fetched, one that holds an object git’s checks refuse is fetched, and must be refused. It also
// finds the git program once, by its full path, so the check and every fetch after it run the same one.

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

/** @typedef {import('./child-place.mjs').Git} Git */

/** Each git function as it runs one program, found once by its full path. @type {WeakMap<Git, Promise<Git>>} */
const pinnedOf = new WeakMap();

/**
 * `git`, running the program it found first by its full path (`git --exec-path`, where git keeps itself), whatever the
 * PATH says later. @param {Git} git @returns {Promise<Git>}
 */
export function pinned(git) {
  let p = pinnedOf.get(git);
  if (!p) {
    p = (async () => {
      const at = await git(tmpdir(), ['--exec-path']);
      if (at.code !== 0) throw new Error('git didn’t say where it is');
      const program = await realpath(join(at.stdout.trim(), 'git'));
      /** @type {any} */
      const exec = (/** @type {string} */ _file, /** @type {any[]} */ ...rest) => /** @type {any} */ (execFile)(program, ...rest);
      /** @type {Git} */
      const one = (cwd, args, o) => git(cwd, args, /** @type {any} */ ({ ...o, exec: /** @type {any} */ (o)?.exec ?? exec }));
      programOf.set(one, program);
      return one;
    })();
    pinnedOf.set(git, p);
  }
  return p;
}

/**
 * Writes an object into a repository as git stores one, loose, without git: its id. @param {string} repo
 * @param {string} type @param {Buffer} body
 */
async function store(repo, type, body) {
  const object = Buffer.concat([Buffer.from(`${type} ${body.length}\0`), body]);
  const id = createHash('sha1').update(object).digest('hex');
  await mkdir(join(repo, '.git', 'objects', id.slice(0, 2)), { recursive: true });
  await writeFile(join(repo, '.git', 'objects', id.slice(0, 2), id.slice(2)), deflateSync(object));
  return id;
}

/** The program each pinned git runs. @type {WeakMap<Git, string>} */
const programOf = new WeakMap();

/** The programs whose self-test passed in this process, whichever git function asked. @type {Set<string>} */
const passed = new Set();

/**
 * Throws unless `git` refuses a bundle with an object git’s checks refuse, fetched as `fetch` fetches one: once a program,
 * in this process.
 * @param {Git} git @param {(repo: string, bundle: string, ref: string) => Promise<{ code: number }>} fetch
 */
export async function refusesBadBundle(git, fetch) {
  // A program that passed once, in this process, is taken as it is; one that failed is checked again, as is a git that
  // isn’t pinned, which has no program to remember it by.
  const program = programOf.get(git);
  if (program && passed.has(program)) return;
  await selfTest(git, fetch);
  if (program) passed.add(program);
}

/** @param {Git} git @param {(repo: string, bundle: string, ref: string) => Promise<{ code: number }>} fetch */
async function selfTest(git, fetch) {
  const dir = await mkdtemp(join(tmpdir(), 'postbox-git-check-'));
  try {
    const [from, to] = [join(dir, 'from'), join(dir, 'to')];
    for (const r of [from, to]) {
      await mkdir(r);
      await git(r, ['init', '--quiet']);
    }
    // A commit with no author email, which only a hand-made object has, over the empty tree, both written as git stores
    // them.
    const tree = await store(from, 'tree', Buffer.alloc(0));
    const id = await store(from, 'commit', Buffer.from(`tree ${tree}\nauthor nobody 1 +0000\ncommitter nobody 1 +0000\n\ncheck\n`));
    await git(from, ['update-ref', 'refs/heads/check', id]);
    const bundle = join(dir, 'check.bundle');
    await git(from, ['bundle', 'create', bundle, 'refs/heads/check']);
    if ((await fetch(to, bundle, 'refs/heads/check')).code === 0)
      throw new Error('this computer’s git took a bundle git should refuse, so it takes none from another computer: install git’s own build');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Forgets which programs passed, so a test can ask again. */
export const forgetChecks = () => passed.clear();
