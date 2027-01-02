// Context window resolution and active context usage percentage calculation across backends.

/**
 * What a model’s context window is taken for until its harness reports it, by family and never by version, so a new
 * model works from its first turn with nothing added here. A harness’s own report always wins: Codex’s comes with each
 * count and Claude Code’s with each result, and Kiro reports the share itself. Antigravity reports no window, so there
 * the assumption stays. Claude Code’s short names (model-tiers.mjs) are its families too.
 */
const MILLION = /^(?:(?:gemini|claude)-|(?:opus|sonnet|haiku)$)/;

/** The window a model is assumed to have, by its family, or null for one of no known family. @param {unknown} model @returns {number|null} */
export const assumedWindow = (model) => (MILLION.test(String(model ?? '')) ? 1_000_000 : null);

/**
 * The same for a model agy runs: Gemini’s alone. What agy gives another provider’s model is its own choice, and it never
 * says, so that stays unknown. @param {unknown} model
 */
export const agyWindowFor = (model) => (String(model ?? '').startsWith('gemini-') ? assumedWindow(model) : null);

/** Whether a token count a backend sent is usable: a finite number, not negative. JSON can carry 1e400, which is Infinity. */
const isCount = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0;

/**
 * The share of a window some tokens of context are, in percent, or null when it can’t be known. A request a model took
 * can’t be larger than its window, so one past the window Postbox has shows that window is wrong: the share is unknown,
 * never a full ring on an agent that goes on working (#2582).
 * @param {number} used @param {number} window @returns {number|null}
 */
export const shareOf = (used, window) => (isCount(used) && isCount(window) && window > 0 && used <= window ? (used / window) * 100 : null);

/**
 * The active context percentage for an Antigravity step.
 * In Antigravity CLI usage reporting, total_tokens = input_tokens + output_tokens, meaning
 * input_tokens counts only uncached prompt tokens and cache_read_tokens counts cached prompt tokens.
 * Together, input_tokens + cache_read_tokens represent the full prompt context loaded into the model.
 * Recorded in tests/fixtures/antigravity-cli/error-after-refusal.jsonl, step 32: input_tokens (2,682) +
 * output_tokens (248) = 2,930 total_tokens, while cache_read_tokens is 20,545.
 * A count that isn’t a finite, non-negative number makes the percentage unknown, rather than one added as text or NaN.
 */
export function agyContextPercent(usage, window) {
  const used = agyContextTokens(usage);
  if (!used) return null;
  const share = shareOf(used, window);
  return share === null ? null : Math.round(share);
}

/** The tokens of context an Antigravity step carried (agyContextPercent), or null when its counts aren’t usable. @param {any} usage */
export function agyContextTokens(usage) {
  const input = usage?.input_tokens ?? 0;
  const cached = usage?.cache_read_tokens ?? 0;
  return usage && isCount(input) && isCount(cached) ? input + cached : null;
}

/**
 * The active context percentage for a Codex turn from thread/tokenUsage/updated.
 * Codex reports tokenUsage.modelContextWindow directly. When null or omitted, no percentage is shown.
 * tokenUsage.last.inputTokens represents active prompt context (cachedInputTokens is a subset of inputTokens).
 */
export function codexContextPercent(inputTokens, window) {
  if (!isCount(inputTokens) || inputTokens <= 0) return null;
  const share = shareOf(inputTokens, window);
  return share === null ? null : Math.round(share);
}

/** A Claude turn’s window until its result reports the real one. */
export const windowFor = (/** @type {unknown} */ model, fallback = 200_000) => assumedWindow(model) ?? fallback;

/** The tokens of context a Claude request carried, cached ones included. @param {any} usage */
export const contextTokens = (usage) => (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);

/** The share of the context window a request used, in percent, or null when unknown (shareOf). */
export function contextPercent(usage, window) {
  if (!usage || !window) return null;
  return shareOf(contextTokens(usage), window);
}
