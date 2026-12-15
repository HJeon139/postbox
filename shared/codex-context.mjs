// Codex’s optional model_context_window setting (#2118): lets a Codex persona opt into an extended context window
// (such as 1,050,000 tokens) without overriding Codex’s user configuration or default when unset.

export const MIN_CODEX_CONTEXT_WINDOW = 16_000;
export const EXTENDED_CODEX_CONTEXT_WINDOW = 1_050_000;
export const MAX_CODEX_CONTEXT_WINDOW = EXTENDED_CODEX_CONTEXT_WINDOW;

export const CODEX_CONTEXT_OPTIONS = /** @type {const} */ ([
  ['', 'Codex’s default'],
  [String(EXTENDED_CODEX_CONTEXT_WINDOW), 'Extended (1.05M tokens)'],
]);

/** A count of tokens in short, such as “25k” or “1.05M”; '' when there is none. @param {unknown} tokens */
export function formatTokens(tokens) {
  if (typeof tokens !== 'number' || !Number.isFinite(tokens) || tokens <= 0) return '';
  if (tokens >= 999_500) return `${Number((tokens / 1_000_000).toFixed(2))}M`;
  return tokens < 1000 ? String(Math.round(tokens)) : `${Math.round(tokens / 1_000)}k`;
}

/**
 * Formats a harness-reported context window for display (“1.05M context”, “828k context”, “258k context”), or '' when
 * none was reported. Never inferred from the model name (#2118).
 * @param {unknown} tokens
 */
export const formatContextWindow = (tokens) => {
  const n = formatTokens(tokens);
  return n && `${n} context`;
};
