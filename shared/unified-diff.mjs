// What a unified diff looks like: its hunk header, and the lines a diff starts with. A review’s check (#2225,
// review-content.mjs) and a file edit’s patch (server/adapters/work-calls.mjs) read it here. Pure and node-free.

/** A hunk header, “@@ -1,4 +1,5 @@”, with the new side’s start and count as groups 1 and 2. */
export const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

// A commit’s first line, as git log -p, git show (“commit <sha>”) and git format-patch (“From <sha> ”) print it.
const COMMIT = /^(?:commit|From) [0-9a-f]{40}(?: |$)/;

/**
 * Whether lines[i] starts a unified diff: a commit’s or git’s header, svn’s “Index:” with its “====” line, a hunk
 * header, or a “--- old” line with its “+++ new” line after it. @param {string[]} lines @param {number} i
 */
export function startsDiff(lines, i) {
  const line = lines[i] ?? '';
  const next = lines[i + 1] ?? '';
  if (line.startsWith('diff --git ') || COMMIT.test(line) || HUNK.test(line)) return true;
  if (line.startsWith('Index: ')) return /^={4,}$/.test(next);
  return /^--- \S/.test(line) && /^\+\+\+ \S/.test(next);
}
