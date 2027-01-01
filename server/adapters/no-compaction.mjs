// /compact for a backend with no compaction Postbox can run in a headless turn (#1811, #1812): Kiro CLI and
// Antigravity refuse it before it’s posted, through the hook Codex uses for a conversation not started yet (#425), and
// say why, rather than pass it to the model as a prompt (designs/backends.md, “No `/compact`”).

/** /compact, alone or with words after it: what Codex runs as its compaction (codex.mjs) and the others refuse. */
export const COMPACT = /^\/compact(?:\s|$)/;

/**
 * An adapter’s `refuses` for a harness with no compaction: /compact, alone or with words after it, is refused with the
 * reason; any other command goes on.
 * @param {string} harness  its name, as the person knows it
 * @returns {(line: string, state: any, handle: string) => string | null}
 */
export function noCompaction(harness) {
  return (line, _state, handle) =>
    COMPACT.test(String(line ?? '')) ? `@${handle} can’t compact its conversation: ${harness} has no compaction Postbox can run.` : null;
}
