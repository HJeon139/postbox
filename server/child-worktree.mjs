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
 * Each path to the folder in a task, whole, so none is read again from inside another: a spelling of the folder’s top as
 * a whole name, the longest first, as its group, then what follows it up to a space, a quote, a bracket or another mark
 * that ends a path in a sentence, or up to another such path joined to it by a mark that’s not an ASCII letter or digit,
 * “_”, “.”, “-” or “/”, as in “a.txt、/app/b.txt”. Each character is looked past once, so a long task is read in one pass.
 * @param {string[]} repos
 */
const pathsThrough = (repos) => {
  const tops = repos
    .toSorted((a, b) => b.length - a.length)
    .map((top) => escapeRegExp(top))
    .join('|');
  const whole = '(?=/|$|[^\\w.-]|\\.(?:\\s|$))';
  // lint-allow regex: each top is escaped just above, and the rest is constant.
  return new RegExp(`(${tops})${whole}(?:(?![^\\w./-](?:${tops})${whole})[^\\s'"\`‘’“”<>()[\\]{},;:|])*`, 'g');
};

/** What closes a path after a name: a line’s anchor, such as “#L10” or “#L3-L9”, then a sentence’s closing marks. */
const CLOSING = /(?<=[^/.!?#])(?:#L\d+(?:-L?\d+)?)?[.!?]*$/;
/** The same, with the “*” and “_” of bold or an underline, for a path that one of them opened. */
const CLOSING_MARKED = /(?<=[^/.!?*_#])(?:#L\d+(?:-L?\d+)?)?[*_.!?]*$/;

/**
 * The path a match names, as written: without what closes it after a name, or a folder’s one closing slash. A “*” or “_”
 * goes only when one opened the path, as in “**draft.md**”, so “__pycache__” keeps its own. A “.”, “..” or “//” at its
 * end stays, so the path is refused as it is, as does a name made only of marks. Marks are matched only from after a
 * name’s last character, so a long run is read once. @param {string} run @param {string} [opened]  the character before it
 */
const pathOf = (run, opened = '') => run.replace(opened === '*' || opened === '_' ? CLOSING_MARKED : CLOSING, '').replace(/(?<=[^/])\/$/, '');

/**
 * The paths in the parent’s folder the task names, each once, spelled as a host’s path must be: none with “..”, “.”
 * or “//” in it, whose place in the folder git can’t be asked. The first NAMED_FILES, as a host is asked them. @param {string} task @param {import('./remote/host/child-place.mjs').Place} place
 * @returns {string[]}
 */
export function pathsIn(task, { repos }) {
  if (!repos.length) return [];
  const paths = [...task.matchAll(pathsThrough(repos))].map((m) => pathOf(m[0], task[m.index - 1]));
  return [...new Set(paths)].filter((path) => checkHostPath(path, 'path').ok).slice(0, NAMED_FILES);
}

/**
 * The task with each path to the parent’s folder turned into the same one in the child’s copy: an agent names files as it
 * sees them, and a child that followed such a path worked in its parent’s folder. Those in `kept` stay as they are: git
 * ignores them, so the copy hasn’t them, and the child reads its parent’s (designs/architecture/child-sessions.md, “An
 * ignored input”). Each path is read once and decided whole: only the folder’s top at its start is rewritten.
 * @param {string} task @param {Place} place @param {string[]} [kept]
 */
export function inPlace(task, { repos, dir }, kept = []) {
  if (!repos.length) return task; // no folder to find: an empty pattern would match everywhere
  return task.replace(pathsThrough(repos), (run, top, at) => (kept.includes(pathOf(run, task[at - 1])) ? run : `${dir}${run.slice(top.length)}`));
}

/** How many kept paths a child’s brief names; it counts the rest, of up to NAMED_FILES. */
const KEPT_NAMED = 3;

/**
 * What a child is told when its task keeps paths its parent’s (designs/architecture/child-sessions.md, “An ignored
 * input”): a path can’t show whether it’s for reading or writing, so those are for reading, and what it writes goes to
 * the same path in its copy. It names the kept paths, not the folder’s top: a copy inside that folder shares its top,
 * so “under the top” would take in the paths rewritten into the copy too. Nothing when none is kept.
 * @param {Place} place @param {string[]} [kept]
 */
export function keptNote({ dir }, kept = []) {
  if (!kept.length) return '';
  const named = kept.slice(0, KEPT_NAMED);
  const more = kept.length - named.length;
  const last = more ? `${more} more that aren’t under ${dir}` : named.pop();
  const list = named.length ? `${named.join(', ')} and ${last}` : last;
  return ` Of the paths in your task, ${list} ${kept.length === 1 ? 'is' : 'are'} for reading, and anything you write goes to the same path under ${dir}.`;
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
