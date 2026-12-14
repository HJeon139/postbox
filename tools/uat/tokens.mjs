// The tokens a run used, for its report and its record. Every harness but Kiro reports them, so the agents’ add up
// across harnesses, where dollars are Claude Code’s alone (tools/uat/cost.mjs). As in the app, a count is all of them:
// in, out, and read from and written to the cache. A turn stopped before its result reports none, so it isn’t counted.

import { resultTokens } from '../../server/adapters/claude-usage.mjs';
import { formatTokens } from '../../shared/work.mjs';
import { codexTokens } from './cost.mjs';
import { agyTokens, kiroCredits } from './room-checks-backends.mjs';

const sum = (/** @type {number[]} */ counts) => counts.reduce((a, n) => a + n, 0);

/** A Claude Code result’s own tokens, all kinds added up, or null for one that reports none. @param {any} result */
export function tokensOf(result) {
  const t = resultTokens(result);
  return t ? sum(Object.values(t)) : null;
}

/** A count so far and one more result’s, which are its own even in a resumed session: null while none has reported any. */
export function plusTokens(/** @type {number|null} */ count, /** @type {any} */ result) {
  const more = tokensOf(result);
  return more === null ? count : (count ?? 0) + more;
}

/**
 * The tokens each harness’s turns used. A harness that reported none is left out, rather than counted as 0.
 * @param {{ streams?: any[], codexStreams?: any[], agyStreams?: any[] }} facts
 * @returns {{ total: number|null, by: Record<string, number> }}  total: null when no turn reported any
 */
export function agentsTokens(facts) {
  const results = (facts.streams ?? []).flatMap((s) => (s.events ?? []).filter((/** @type {any} */ e) => e?.type === 'result'));
  const all = {
    'Claude Code': sum(results.map((e) => tokensOf(e) ?? 0)),
    Codex: codexTokens(facts.codexStreams ?? []),
    Antigravity: agyTokens(facts.agyStreams ?? []),
  };
  const by = Object.fromEntries(Object.entries(all).filter(([, n]) => n > 0));
  const counts = Object.values(by);
  return { total: counts.length ? sum(counts) : null, by };
}

const said = (/** @type {number|null|undefined} */ n) => (typeof n === 'number' ? `${formatTokens(n)} tokens` : 'no tokens recorded');

/**
 * “Usage: agents 1.2 M tokens (Claude Code 1.1 M, Codex 84 k) and 0.15 Kiro credits, tester 310 k tokens.”
 * @param {any} facts  @param {{ tokens?: number|null }} tester
 */
export function tokensLine(facts, tester) {
  const { total, by } = agentsTokens(facts);
  const each = Object.entries(by).map(([name, n]) => `${name} ${formatTokens(n)}`);
  const split = each.length > 1 ? ` (${each.join(', ')})` : '';
  // Kiro reports credits, and no tokens.
  const credits = kiroCredits(facts.kiroStreams ?? []);
  const agents = [total === null && credits ? null : `${said(total)}${split}`, credits ? `${credits.toFixed(2)} Kiro credits` : null];
  return `Usage: agents ${agents.filter(Boolean).join(' and ')}, tester ${said(tester.tokens)}.`;
}
