// What a unified diff looks like. A file edit’s patch (server/adapters/work-calls.mjs) reads it here. Pure and
// node-free.

/** A hunk header, “@@ -1,4 +1,5 @@”, with the new side’s start and count as groups 1 and 2. */
export const HUNK = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
