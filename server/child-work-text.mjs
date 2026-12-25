// Where a temporary agent’s work is, for its parent’s result (#1614; designs/architecture/child-sessions.md, “Its files”):
// its branch, the files it changed, and the commands that apply them and delete it.

import { applyCommand, dropCommand } from './child-worktree.mjs';
import { asRead, isSetupPath } from './remote/host/child-setups.mjs';

/**
 * The files among those a child changed that set up agents and tools, which a child on another computer’s parent reads
 * before it applies the change (the design’s sixth security rule). @param {string[]} files
 */
const setupFiles = (files) => files.filter((f) => isSetupPath(f) || f.split('/').some(isToolName));

/** Beside the setups a harness loads, what a project runs of its own: its git hooks and package scripts, as a Mac reads the name. @param {string} name */
const isToolName = (name) => ['.githooks', 'package.json'].includes(asRead(name));

/** @typedef {{ dir: string, files: string[], more: number }} Kept */
/** @typedef {{ branch: string | null, files: string[], more: number, kept?: Kept, why?: string, dropped?: string[] }} Left */

/** Some files, named. @param {{ files: string[], more: number }} o */
const named = ({ files, more }) => `${files.join(', ')}${more ? `, and ${more} more` : ''}`;

/**
 * Where what git ignores in its folder was kept (#2594), for its parent, or for whom a handed message’s answer goes to:
 * on the computer it worked on, for one that moved. @param {Kept | undefined} kept @param {any} [back]
 */
export const keptText = (kept, back = null) =>
  kept
    ? `\n\nIt left files git ignores, which aren’t on a branch, so Postbox kept them in ${kept.dir}${back ? ', on the computer it worked on' : ''}: ${named(kept)}. Copy what you want from there.`
    : '';

/**
 * Where its work is, for its parent. A child on another computer (`back`) brought its branch back to its parent’s
 * repository, which the commands name, and its result names what it changed that sets up agents and tools.
 * Its branch starts from its starter’s uncommitted work: “your”, or that starter’s name (`of`) when another reads it.
 * @param {Left | null} left @param {any} place @param {any} [back] @param {string} [of]
 */
export function workText(left, place, back = null, of = '') {
  if (!left) return '';
  if (left.why) return `\n\nPostbox couldn’t put its work away (${left.why}), so look in ${place.dir}${back ? ', on the computer it worked on' : ''}.`;
  // What a child here of an agent on a host changed of what sets up a harness, which isn’t on its branch (child-setups.mjs).
  const dropped = left.dropped?.length ? ` Postbox left out its changes to what sets up agents: ${left.dropped.join(', ')}.` : '';
  if (!left.branch && dropped) return `\n\nIt gives back no changes.${dropped}`;
  if (!left.branch) return left.kept ? '' : '\n\nIt changed no files.';
  const at = back ? { ...place, repo: back.repo } : place;
  const files = named(left);
  const setup = back ? setupFiles(left.files) : [];
  return [
    `\n\nIts changes are committed on the branch ${left.branch}: ${files}. They aren’t in your folder yet.`,
    setup.length ? ` It changed what sets up agents and tools: ${setup.join(', ')}. Read it before you apply anything.` : '',
    dropped,
    ' To apply them, and only them:',
    `\n\n    ${applyCommand(at)}`,
    `\n\nDon’t merge the branch: it starts from a commit of ${of ? `${of}’s` : 'your'} uncommitted work. If a change doesn’t fit your files as they are now, git changes none of them and says which, so make that one by hand. Once you have what you want, delete the branch:`,
    `\n\n    ${dropCommand(at)}`,
  ].join('');
}
