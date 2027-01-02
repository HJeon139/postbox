// Which paths in a temporary agent’s task git ignores, so its copy hasn’t them, and its starter’s folder has (#2594;
// designs/architecture/child-sessions.md, “An ignored input”). Git’s answer in the repository the copy’s snapshot came
// from is the snapshot’s own rule, `git add -A` leaving out what git ignores, so it runs where the copy is: here, or in a
// host’s daemon.

import { lstat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { gitTimeoutFor, runGit } from './git-run.mjs';

/** @typedef {import('./child-place.mjs').Place} Place @typedef {import('./child-place.mjs').Git} Git */

/** git as Postbox runs it (git-run.mjs). @type {Git} */
const defaultGit = (cwd, args, o) => runGit(cwd, args, { ...gitTimeoutFor(args), ...o });

/**
 * Those of `paths` in the parent’s folder that its copy lacks because git ignores them there, and that are there to
 * read. A tracked file is never one, as git says, nor is the folder’s top, nor what the copy has anyway, such as the
 * settings Postbox copies in, nor a path not there yet, such as a report to write, which is the copy’s, where the child’s
 * work is kept. None when git can’t say, so each path becomes the copy’s, as before.
 * @param {Place} place @param {string[]} paths  absolute, as pathsIn gives them (child-worktree.mjs) @param {Git} [git]
 * @returns {Promise<string[]>}
 */
export async function ignoredOf({ repo, repos, dir }, paths, git = defaultGit) {
  // Each path in the repository, with every spelling of it the task gave: through a link or not.
  /** @type {Map<string, string[]>} */
  const asked = new Map();
  for (const path of paths) {
    const top = repos.toSorted((a, b) => b.length - a.length).find((r) => path.startsWith(`${r}/`));
    if (!top) continue;
    const rel = await upToLink(top, relative(top, path));
    asked.set(rel, [...(asked.get(rel) ?? []), path]);
  }
  if (!asked.size) return [];
  const ignored = await ignoredBy(git, repo, [...asked.keys()]);
  // A path the copy has is the copy’s, whatever git says, and so is one its parent’s folder hasn’t: each asked without
  // following a link at its end.
  const has = async (/** @type {string} */ top, /** @type {string} */ rel) => Boolean(await lstat(join(top, rel)).catch(() => null));
  const kept = await Promise.all(ignored.map(async (rel) => (!(await has(dir, rel)) && (await has(repo, rel)) ? (asked.get(rel) ?? []) : [])));
  return [...new Set(kept.flat())];
}

/**
 * The path, or the link on its way there: git refuses to say anything of a path beyond a link, and what the link leads
 * to is in the copy only if the link is. @param {string} top @param {string} rel @returns {Promise<string>}
 */
async function upToLink(top, rel) {
  const parts = rel.split('/');
  for (let i = 1; i < parts.length; i++) {
    const st = await lstat(join(top, ...parts.slice(0, i))).catch(() => null);
    if (!st) break; // not there: nothing further along can be a link
    if (st.isSymbolicLink()) return parts.slice(0, i).join('/');
  }
  return rel;
}

/**
 * Those of `rels` git ignores in `repo`. Git refuses a whole ask for one path it can’t judge, such as one inside a
 * submodule, so then each is asked alone. None when git can’t say, so the paths are rewritten as before.
 * @param {Git} git @param {string} repo @param {string[]} rels @returns {Promise<string[]>}
 */
async function ignoredBy(git, repo, rels) {
  // Unquoted, so a name with a letter past ASCII is given back as it was asked; one git still quotes matches none.
  const r = await git(repo, ['-c', 'core.quotePath=false', 'check-ignore', '--', ...rels]);
  if (r.code === 0) return r.stdout.split('\n').filter((rel) => rels.includes(rel));
  if (r.code === 1 || rels.length === 1) return []; // 1: git ignores none of them
  /** @type {string[]} */
  const each = [];
  for (const rel of rels) each.push(...(await ignoredBy(git, repo, [rel])));
  return each;
}
