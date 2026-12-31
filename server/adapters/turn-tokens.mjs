// A Codex or Antigravity turn’s tokens, in the work ledger’s shape (#2890): what its harness read apart from the cache
// (input), wrote (output), read from the cache (cacheRead) and wrote to it (cacheWrite). Each adapter reports them with
// ctx.usage, as server/adapters/claude-stream.mjs does for Claude Code; the ledger keeps the latest (server/ledger.mjs).

const n = (/** @type {unknown} */ v) => (Number.isFinite(v) ? Number(v) : 0);

/**
 * Codex’s counts, from a thread/tokenUsage/updated reading. Its inputTokens include the cached ones.
 * @param {any} u
 */
const codexCounts = (u) => ({
  input: n(u?.inputTokens) - n(u?.cachedInputTokens),
  output: n(u?.outputTokens),
  cacheRead: n(u?.cachedInputTokens),
  cacheWrite: n(u?.cacheWriteInputTokens),
});

/** @param {Record<string, number>} a @param {Record<string, number>} b @param {number} sign */
const plus = (a, b, sign = 1) => ({
  input: a.input + sign * b.input,
  output: a.output + sign * b.output,
  cacheRead: a.cacheRead + sign * b.cacheRead,
  cacheWrite: a.cacheWrite + sign * b.cacheWrite,
});

/**
 * A Codex turn’s tokens: the thread’s total now, less its total before the turn’s first request (that reading’s total
 * less its last request), since the thread’s total counts its earlier turns too. Returns what the turn has spent so far.
 * A thread resumed says its total again before the turn starts: that’s what came before, and none of it is the turn’s.
 * @returns {(tokenUsage: any, started: boolean) => Record<string, number> | null}
 */
export function codexTurnTokens() {
  /** @type {Record<string, number> | null} */
  let before = null;
  return (tokenUsage, started) => {
    if (!tokenUsage?.total) return null;
    const total = codexCounts(tokenUsage.total);
    if (!started) {
      before = total;
      return null;
    }
    before ??= plus(total, codexCounts(tokenUsage.last ?? tokenUsage.total), -1);
    return plus(total, before, -1);
  };
}

/**
 * Antigravity’s counts, from a step’s usage. Its input_tokens leave out the cached ones, and it writes
 * no cache of its own. @param {any} u
 */
const agyCounts = (u) => ({ input: n(u?.input_tokens), output: n(u?.output_tokens), cacheRead: n(u?.cache_read_tokens), cacheWrite: 0 });

/**
 * An Antigravity turn’s tokens: the sum of its steps’ so far, each counted once whatever updates it gets. Not the
 * result’s usage, which counts the conversation’s earlier turns too.
 * @returns {(key: string, usage: any) => Record<string, number>}
 */
export function agyTurnTokens() {
  /** @type {Map<string, Record<string, number>>} */
  const steps = new Map();
  const zero = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  return (key, usage) => {
    steps.set(key, agyCounts(usage));
    return [...steps.values()].reduce((a, b) => plus(a, b), zero);
  };
}
