// What a unified diff looks like: its hunk header, and the lines a diff starts with. A review’s check (#2225,
// review-content.mjs) and a file edit’s patch (server/adapters/work-calls.mjs) read it here. Pure and node-free.

/** A hunk header, “@@ -1,4 +1,5 @@”, with the new side’s start and count as groups 1 and 2. */
export const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;

/**
 * Whether lines[i] starts a unified diff: git’s header, svn’s, a hunk header, or a “--- old” line with its
 * “+++ new” line after it. @param {string[]} lines @param {number} i
 */
export function startsDiff(lines, i) {
  const line = lines[i] ?? '';
  if (line.startsWith('diff --git ') || line.startsWith('Index: ') || HUNK.test(line)) return true;
  return /^--- \S/.test(line) && /^\+\+\+ \S/.test(lines[i + 1] ?? '');
}
