// Which agent in a turn made a call to Postbox’s MCP server (#2780): the turn’s own, or a subagent’s. Claude Code is
// reported to name each call’s tool_use block in `_meta`, and the turn’s stream reports that block with the subagent call
// it’s under (turn-work.mjs, seeCall). No Postbox recording holds that `_meta` yet, and no other harness names its
// calls: a call that names none, names another call’s block, or whose block the stream doesn’t report in time, is judged
// by the count of subagents’ ending reactions (designs/rooms-at-scale.md, “A turn that ends on a reaction”).

import { CALLER_ID_MAX, CALLER_WAIT_MS, CALLER_WAITS_MAX } from '../shared/limits.mjs';
import { LOOKS, postboxTool } from './tool-gate.mjs';
import { seenCall, whenCallSeen } from './turn-work.mjs';

/** The key under `_meta` that Claude Code names a call’s tool_use block by, as reported for 2.1.316 to 2.1.339. */
const USE_ID = 'claudecode/toolUseId';

/** @typedef {'own' | 'subagent' | null} CallBy  who in the turn made a call; null when Postbox can’t tell */

/** The calls a call to Postbox has named already: the agent sends the id, so one names one call, once. */
const named = new WeakSet();

/**
 * What a turn’s waits for their calls’ lines share: how many wait now, and what ends them all as the turn ends.
 * @param {any} turn @returns {{ count: number, end: AbortController }}
 */
const waitsOf = (turn) => (turn.callerWaits ??= { count: 0, end: new AbortController() });

/** The turn ends: its calls stop waiting for their lines, and are judged as ones that named none. @param {any} turn */
export const endCallerWaits = (turn) => turn.callerWaits?.end.abort();

/**
 * Who in `turn` made a call whose rules ask it: a reaction, which may end the turn, or a look, after which the turn’s
 * words were written before it knew (ending-reaction.mjs). Its block may reach Postbox after the call, by the other
 * pipe, so this waits for it up to CALLER_WAIT_MS, while its client (`signal`) and turn last. Any other call isn’t
 * waited on, nor one whose id is too long, nor one past the turn’s CALLER_WAITS_MAX waits.
 * @param {any} turn  the turn the call came from, or null @param {string} name @param {any} params  the call’s params
 * @param {AbortSignal | null} [signal]  aborted when the call’s client disconnects
 * @returns {Promise<CallBy>}
 */
export async function callBy(turn, name, params, signal = null) {
  const id = params?._meta?.[USE_ID];
  if (!turn || typeof id !== 'string' || !id || id.length > CALLER_ID_MAX) return null;
  if (name !== 'react' && !LOOKS.has(name)) return null;
  const waits = waitsOf(turn);
  if (!seenCall(turn, id) && waits.count >= CALLER_WAITS_MAX) return null;
  const ends = [waits.end.signal, turn.abort?.signal, signal].filter((s) => s instanceof AbortSignal);
  waits.count++;
  const call = await whenCallSeen(turn, id, CALLER_WAIT_MS, AbortSignal.any(ends)).finally(() => waits.count--);
  // The id names the call only if the stream showed it as this tool, still waiting for its answer, and no call named it
  // before: another call’s id, a subagent’s Read or a parent’s Bash, would swap whose the call is.
  if (!call || postboxTool(call.name) !== name || call.state === 'answered' || named.has(call)) return null;
  named.add(call);
  return call.parent ? 'subagent' : 'own';
}
