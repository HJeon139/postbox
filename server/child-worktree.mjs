// What a child agent’s copy of its parent’s folder means to the two of them (#1614; designs/architecture/child-sessions.md,
// “Its files”): its task in the copy’s own paths, the rules that keep it there, and the commands that bring its changes
// back. The copy itself is made and closed where the agents run (remote/host/child-place.mjs).

import { join, relative, sep } from 'node:path';
import { escapeRegExp } from '../shared/regex.mjs';
import { NAMED_FILES } from '../shared/remote-protocol-place.mjs';
import { checkHostPath } from '../shared/remote-settings.mjs';

/** @typedef {import('./remote/host/child-place.mjs').Place} Place */

/** Whether a path is a folder or in it. @param {string} path @param {string} folder */
const within = (path, folder) => path === folder || path.startsWith(`${folder}${sep}`);

/**
 * Where a folder is in the children’s copies of it, and in theirs. @param {Place[]} places @param {string} folder @returns {string[]}
 */
export function copiesOf(places, folder) {
  return places.flatMap((p) => {
    const top = p.repos.find((repo) => within(folder, repo));
    if (!top || within(folder, p.dir)) return [];
    const copy = join(p.dir, relative(top, folder));
    return [
      copy,
      ...copiesOf(
        places.filter((x) => x !== p),
        copy,
      ),
    ];
  });
}

/**
 * Each spelling of the folder’s top as a whole name, the longest first: followed by a path in it, or by what ends a path,
 * but not by more of a name. @param {string[]} repos
 */
const topsIn = (repos) => {
  const tops = repos.toSorted((a, b) => b.length - a.length);
  return new RegExp(`(?:${tops.map((top) => escapeRegExp(top)).join('|')})(?=/|$|[^\\w.-]|\\.(?:\\s|$))`, 'g');
};

/** What a path runs through: no space, quote, bracket or other mark that ends one in a sentence. */
const PATH_RUN = /[^\s'"`‘’“”<>()[\]{},;:|]*/y;

/** The path that starts at `at` in `text`, without a sentence’s end or a folder’s slash. @param {string} text @param {number} at */
function pathAt(text, at) {
  PATH_RUN.lastIndex = at;
  return (PATH_RUN.exec(text)?.[0] ?? '').replace(/[.!?]+$/, '').replace(/\/+$/, '');
}

/**
 * The paths in the parent’s folder the task names, each once, spelled as a host’s path must be: none with “..”, “.”
 * or “//” in it, whose place in the folder git can’t be asked. The first NAMED_FILES, as a host is asked them. @param {string} task @param {import('./remote/host/child-place.mjs').Place} place
 * @returns {string[]}
 */
export function pathsIn(task, { repos }) {
  const paths = [...task.matchAll(topsIn(repos))].map((m) => pathAt(task, m.index));
  return [...new Set(paths)].filter((path) => checkHostPath(path, 'path').ok).slice(0, NAMED_FILES);
}

/**
 * The task with each path to the parent’s folder turned into the same one in the child’s copy: an agent names files as it
 * sees them, and a child that followed such a path worked in its parent’s folder. Those in `kept` stay as they are: git
 * ignores them, so the copy hasn’t them, and the child reads its parent’s (designs/architecture/child-sessions.md, “An
 * ignored input”). Each path is read once, with the longest spelling of the folder first.
 * @param {string} task @param {Place} place @param {string[]} [kept]
 */
export function inPlace(task, { repos, dir }, kept = []) {
  return task.replace(topsIn(repos), (top, at) => (kept.includes(pathAt(task, at)) ? top : dir));
}

/**
 * Claude Code rules that keep a child’s edits out of its parent’s folder. None where its own copy is inside that folder,
 * as when Postbox’s data folder is: they’d shut it out of its own. @param {Place} place @returns {string[]}
 */
export const keepOut = ({ repos, dir }) => repos.filter((top) => !within(dir, top)).map((top) => `Edit(/${top}/**)`);

/** @param {string} word */
const quoted = (word) => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * The command that puts a child’s changes, and only those, in its parent’s files: all of them, or none if one doesn’t fit.
 * diff-tree, since `git diff` writes a patch the person’s own settings shape. @param {Place} place
 */
export const applyCommand = ({ repo, base, branch }) => `git -C ${quoted(repo)} diff-tree -p --binary ${base} ${branch} | git -C ${quoted(repo)} apply`;

/** The command that deletes a child’s branch, once its parent has what it wants of it. @param {Place} place */
export const dropCommand = ({ repo, branch }) => `git -C ${quoted(repo)} branch -D ${branch}`;
