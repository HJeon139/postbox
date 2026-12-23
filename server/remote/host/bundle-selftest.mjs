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
import { gitsReason } from './worktree-state.mjs';

/** @typedef {import('./child-place.mjs').Git} Git */

/** Git with no config but the repository’s own: not the system’s, nor the person’s global one. */
export const OWN_CONFIG_ONLY = Object.freeze({ GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' });

/** What git says when its checks refuse the check’s commit: the author line has no email. */
const REFUSED_FOR_ITS_CHECKS = /missingEmail/;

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
 * @param {Git} git @param {(repo: string, bundle: string, ref: string) => Promise<{ code: number, stderr: string }>} fetch
 */
export async function refusesBadBundle(git, fetch) {
  // A program that passed once, in this process, is taken as it is; one that failed is checked again, as is a git that
  // isn’t pinned, which has no program to remember it by.
  const program = programOf.get(git);
  if (program && passed.has(program)) return;
  await selfTest(git, fetch);
  if (program) passed.add(program);
}

/**
 * Runs one step of the check’s own setup, with no config but its repository’s, and throws if it fails: a setup that
 * failed isn’t git refusing the bundle. @param {Git} git @param {string} cwd @param {string[]} args
 */
async function setUp(git, cwd, args) {
  const r = await git(cwd, args, { env: OWN_CONFIG_ONLY });
  if (r.code !== 0) throw new Error(`the check of this computer’s git couldn’t set itself up: ${gitsReason(r)}`);
}

/** @param {Git} git @param {(repo: string, bundle: string, ref: string) => Promise<{ code: number, stderr: string }>} fetch */
async function selfTest(git, fetch) {
  const dir = await mkdtemp(join(tmpdir(), 'postbox-git-check-'));
  try {
    const [from, to] = [join(dir, 'from'), join(dir, 'to')];
    for (const r of [from, to]) {
      await mkdir(r);
      await setUp(git, r, ['init', '--quiet', '--object-format=sha1']);
    }
    // A commit with no author email, which only a hand-made object has, over the empty tree, both written as git stores
    // them.
    const tree = await store(from, 'tree', Buffer.alloc(0));
    const id = await store(from, 'commit', Buffer.from(`tree ${tree}\nauthor nobody 1 +0000\ncommitter nobody 1 +0000\n\ncheck\n`));
    await setUp(git, from, ['update-ref', 'refs/heads/check', id]);
    const bundle = join(dir, 'check.bundle');
    await setUp(git, from, ['bundle', 'create', bundle, 'refs/heads/check']);
    // Only a refusal for its checks counts: a fetch that failed for any other reason says nothing of them.
    const r = await fetch(to, bundle, 'refs/heads/check');
    if (r.code === 0) throw new Error('this computer’s git took a bundle git should refuse, so it takes none from another computer: install git’s own build');
    if (!REFUSED_FOR_ITS_CHECKS.test(r.stderr))
      throw new Error(`this computer’s git didn’t refuse it for its checks, so it takes no bundle from another computer: ${gitsReason(r)}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Forgets which programs passed, so a test can ask again. */
export const forgetChecks = () => passed.clear();
