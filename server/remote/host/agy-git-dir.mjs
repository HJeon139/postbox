// How git reads a worktree’s pointers (#1709): a worktree’s .git is a file naming the main repository’s
// `.git/worktrees/<name>`, whose commondir names the repository’s .git. Postbox reads them to find an agent’s worktree
// and its branch (agent-worktree.mjs, worktree-sweep.mjs, worktree-state.mjs).

/**
 * A `.git` file’s or a `commondir`’s path, read as git reads it (setup.c): trailing newlines stripped and nothing else,
 * and a `.git` file only when it starts with `gitdir: `. Null when git wouldn’t read one there.
 * @param {string} text @param {string} [prefix]
 */
export function gitPointer(text, prefix = '') {
  if (!text.startsWith(prefix)) return null;
  return text.slice(prefix.length).replace(/[\r\n]+$/, '') || null;
}
