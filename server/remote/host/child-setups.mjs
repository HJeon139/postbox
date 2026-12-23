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

/** Those names as pathspecs, at any depth, with what’s below one that’s a folder. */
const SPECS = SETUPS.flatMap((name) => [`:(glob)**/${name}`, `:(glob)**/${name}/**`]);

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
  const changed = await git(dir, ['diff', '--name-only', '-z', '--no-renames', base, head, '--', ...SPECS]);
  const dropped = changed.stdout.split('\0').filter(Boolean);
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
