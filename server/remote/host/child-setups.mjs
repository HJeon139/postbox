// What a harness loads a setup from, which a child here of a parent on a host gets none of from its copy and gives none
// back (#2592; designs/architecture/child-sessions.md, “On another computer”, the security rules).

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gitsReason } from './worktree-state.mjs';

/** @typedef {import('./child-place.mjs').Git} Git */

/** Whose commits these are: Postbox’s, as child-place.mjs’s. */
const IDENTITY = Object.freeze({
  GIT_AUTHOR_NAME: 'Postbox',
  GIT_AUTHOR_EMAIL: 'postbox@postbox.invalid',
  GIT_COMMITTER_NAME: 'Postbox',
  GIT_COMMITTER_EMAIL: 'postbox@postbox.invalid',
});

/** Runs git, and throws with git’s reason when it refuses. @param {Git} git @param {string} cwd @param {string[]} args @param {object} [o] */
async function must(git, cwd, args, o) {
  const r = await git(cwd, args, o);
  if (r.code !== 0) throw new Error(gitsReason(r));
  return r.stdout.trim();
}

/**
 * Where a harness loads a setup from: settings, hooks, MCP servers or agents, at any depth. A child here of a parent on
 * a host gets none of them from its copy (the design’s sixth security rule): they aren’t checked out in its worktree, as
 * a folder, a file or a link, so they stay on its branch as they were.
 */
export const SETUPS = Object.freeze(['.claude', '.mcp.json', '.kiro', '.codex', '.agents', '.gemini']);

/** The code points HFS+ ignores in a name, as git’s core.protectHFS lists them for `.git`. */
const IGNORED = /[\u200c-\u200f\u202a-\u202e\u206a-\u206f\ufeff]/g;

/**
 * A name as a Mac’s file system compares it, or closer: without what it ignores, composed, in one case. A Mac folds
 * case fully, so ſ reads as s, which lower case alone doesn’t do: going through upper case first does, and the
 * compatibility forms are folded too. It matches what a Mac folds and some more, and a name that matches
 * and isn’t a setup’s own is refused. @param {string} name
 */
const asRead = (name) => name.normalize('NFKC').replace(IGNORED, '').toUpperCase().toLowerCase().normalize('NFKC');

/** The names, as read. */
const READ = new Set(SETUPS.map(asRead));

/** Whether a name in a path reads as one of SETUPS on a Mac. @param {string} name */
export const isSetupName = (name) => READ.has(asRead(name));

/** Whether any step of a path in a repository reads as one of SETUPS. @param {string} path */
export const isSetupPath = (path) => path.split('/').some(isSetupName);

/**
 * Throws if the snapshot names a setup in a way its sparse checkout wouldn’t leave out, in another case or with a
 * character a Mac ignores: on this computer it would load as the setup. @param {Git} git @param {string} repo @param {string} base
 */
export async function refuseSetupLookalikes(git, repo, base) {
  const paths = (await must(git, repo, ['ls-tree', '-r', '-z', '--name-only', '--end-of-options', base])).split('\0');
  const odd = paths.filter((p) => p.split('/').some((n) => isSetupName(n) && !SETUPS.includes(n)));
  if (odd.length) throw new Error(`its project names what this computer reads as a harness’s setup: ${odd.slice(0, 5).join(', ')}`);
}

/**
 * Whether a child’s worktree leaves those names out, as one here of a parent on a host does. @param {Git} git @param {string} dir
 * @returns {Promise<boolean>}
 */
export async function setupsLeftOut(git, dir) {
  return (await git(dir, ['config', '--get', 'core.sparseCheckout'])).stdout.trim() === 'true';
}

/**
 * The commit a child left with every change it made to those names taken back to the snapshot, so its branch carries
 * none of them, and the paths it changed. A child here of a parent on a host may change none: they set up the harness
 * that runs as the person (the design’s sixth security rule). @param {Git} git @param {string} dir @param {string} base
 * @param {string} head @returns {Promise<{ head: string, dropped: string[] }>}
 */
export async function withoutSetups(git, dir, base, head) {
  // Every change, sorted out here rather than by git’s pathspecs, which don’t compare names as a Mac does.
  const changed = await must(git, dir, ['diff', '--name-only', '-z', '--no-renames', '--end-of-options', base, head]);
  const dropped = changed.split('\0').filter((p) => p && isSetupPath(p));
  if (!dropped.length) return { head, dropped };
  const tmp = await mkdtemp(join(tmpdir(), 'postbox-setups-'));
  try {
    const index = join(tmp, 'index');
    await must(git, dir, ['read-tree', head], { index });
    for (const path of dropped) {
      const was = (await git(dir, ['ls-tree', '-z', base, '--', path])).stdout.split('\0')[0];
      const [meta = '', at = ''] = was.split('\t');
      const [mode, , object] = meta.split(' ');
      if (at === path) await must(git, dir, ['update-index', '--add', '--cacheinfo', `${mode},${object},${path}`], { index });
      else await must(git, dir, ['update-index', '--force-remove', '--', path], { index });
    }
    const tree = await must(git, dir, ['write-tree'], { index });
    const message = 'What sets up agents, as it was: a child here of an agent on a host changes none of it';
    return { head: await must(git, dir, ['commit-tree', tree, '-p', head, '-m', message], { env: IDENTITY }), dropped };
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}
