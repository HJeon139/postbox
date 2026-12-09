// Whose tool call it is (designs/508/1975-live-process.md, “Who may call a tool”), the one place mcp.mjs asks. A
// security boundary: reviewed as one (designs/developing.md, “Security”).
//
// A call carries a token in its URL. It’s the running turn’s call if that turn holds the token: the turn’s own (#126),
// or, on a backend whose process can outlive its turn, its process’s, which each turn in that process holds. Between
// turns, a live process’s token is still its process’s, and may read but not write: a write has no turn, thread or
// reply to land on (#2146 opens some). A process Postbox has decided to end (designs/508/1975-live-process.md,
// “Retiring is decided, not waited for”) is retiring, and its token is no one’s from that moment, before the process
// exits, as a stopped turn’s was on main. Any other token is no one’s.

import { sameToken } from './helpers.mjs';

/**
 * Whose call a token makes: `{ turn }` for the session’s running turn, `{ between }` for its live process between
 * turns, or null.
 * @param {any} rt @param {string} sessionId @param {string | null} token
 * @returns {{ turn: any, between?: undefined } | { between: any, turn?: undefined } | null}
 */
export function callerOf(rt, sessionId, token) {
  if (typeof token !== 'string') return null;
  const turn = rt.turns.get(sessionId);
  const execution = rt.running.executionOf(sessionId);
  if (execution?.retiring) return null;
  if (turn) return sameToken(turn.token, token) ? { turn } : null;
  return execution && sameToken(execution.token, token) ? { between: execution } : null;
}

/** Why a call between turns didn’t run, by tool: a write, or a permission prompt, which only a turn asks. */
export const BETWEEN_TURNS = Object.freeze({
  write: 'Postbox shows this in your next turn; the job’s end wakes you. This call came between turns, so it didn’t run.',
  prompt: 'No turn is open, so Postbox didn’t ask the person and the call didn’t run.',
});
