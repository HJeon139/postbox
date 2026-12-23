// Where a temporary agent’s work is, for its parent’s result (#1614; designs/architecture/child-sessions.md, “Its files”):
// its branch, the files it changed, and the commands that apply them and delete it. Moved out of child-close.mjs.

import { applyCommand, dropCommand } from './child-worktree.mjs';

export /** Where its work is, for its parent. @param {{ branch: string | null, files: string[], more: number, why?: string } | null} left @param {any} place */
function workText(left, place) {
  if (!left) return '';
  if (left.why) return `\n\nPostbox couldn’t put its work away (${left.why}), so look in ${place.dir}.`;
  if (!left.branch) return '\n\nIt changed no files.';
  const files = `${left.files.join(', ')}${left.more ? `, and ${left.more} more` : ''}`;
  return [
    `\n\nIts changes are committed on the branch ${left.branch}: ${files}. They aren’t in your folder yet. To apply them, and only them:`,
    `\n\n    ${applyCommand(place)}`,
    `\n\nDon’t merge the branch: it starts from a commit of your uncommitted work. If a change doesn’t fit your files as they are now, git changes none of them and says which, so make that one by hand. Once you have what you want, delete the branch:`,
    `\n\n    ${dropCommand(place)}`,
  ].join('');
}
