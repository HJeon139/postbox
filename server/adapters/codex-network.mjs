// In Auto, a Codex persona that may fetch the web also gets network access for shell commands (#324).
// Codex’s hosted search has its own setting, separate from the shell sandbox.

import { MAX_CODEX_CONTEXT_WINDOW, MIN_CODEX_CONTEXT_WINDOW } from '../../shared/codex-context.mjs';

export const CODEX_TOOL_RULES = { 'web.fetch': ['web_search'] };

/** @param {any} persona */
const mayFetchWeb = (persona) => Array.isArray(persona?.tools) && persona.tools.includes('web.fetch');

/** @param {any} persona */
export const networkOn = (persona) => (persona?.permissionMode ?? 'auto') === 'auto' && mayFetchWeb(persona);

/** @param {any} persona */
export function codexWebSearchArgs(persona) {
  if (mayFetchWeb(persona)) return [];
  return ['-c', 'web_search="disabled"'];
}

/**
 * The `-c model_context_window=<N>` arguments for a Codex app-server launch (local or remote), or empty when unset so
 * Codex’s own default and user configuration stay in place (#2118).
 * @param {{ contextWindow?: unknown } | null | undefined} persona
 * @returns {string[]}
 */
export function codexContextWindowArgs(persona) {
  const n = persona?.contextWindow;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < MIN_CODEX_CONTEXT_WINDOW || n > MAX_CODEX_CONTEXT_WINDOW) return [];
  return ['-c', `model_context_window=${n}`];
}
