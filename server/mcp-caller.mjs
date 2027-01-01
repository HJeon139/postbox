// Whose tool call it is (designs/508/1975-live-process.md, “Who may call a tool”), the one place mcp.mjs asks. A
// security boundary: reviewed as one (designs/developing.md, “Security”).
//
// A call carries a token in its URL: the running turn’s (#126), or its live process’s, which between turns may read but
// not write. A process Postbox has decided to end is retiring, and its token is no one’s from that moment, before it
// exits. Any other token is no one’s.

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

/** Why a write between turns didn’t run. */
export const BETWEEN_TURNS = 'Postbox shows this in your next turn; the job’s end wakes you. This call came between turns, so it didn’t run.';
