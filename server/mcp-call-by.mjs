// Which agent in a turn made a call to Postbox’s MCP server (#2780): the turn’s own, or a subagent’s. Claude Code is
// reported to name each call’s tool_use block in `_meta`, and the turn’s stream reports that block with the subagent call
// it’s under (turn-work.mjs, seeCall). No Postbox recording holds that `_meta` yet, and no other harness names its
// calls: a call that names none, names another call’s block, or whose block the stream doesn’t report in time, is judged
// by the count of subagents’ ending reactions (designs/rooms-at-scale.md, “A turn that ends on a reaction”).

import { CALLER_WAIT_MS } from '../shared/limits.mjs';
import { LOOKS, postboxTool } from './tool-gate.mjs';
import { whenCallSeen } from './turn-work.mjs';

/** The key under `_meta` that Claude Code names a call’s tool_use block by, as reported for 2.1.316 to 2.1.339. */
const USE_ID = 'claudecode/toolUseId';

/** @typedef {'own' | 'subagent' | null} CallBy  who in the turn made a call; null when Postbox can’t tell */

/** The calls a call to Postbox has named already: the agent sends the id, so one names one call, once. */
const named = new WeakSet();

/**
 * Who in `turn` made a call whose rules ask it: a reaction, which may end the turn, or a look, after which the turn’s
 * words were written before it knew (ending-reaction.mjs). Its block may reach Postbox after the call, by the other
 * pipe, so this waits for it up to CALLER_WAIT_MS. Any other call isn’t waited on.
 * @param {any} turn  the turn the call came from, or null @param {string} name @param {any} params  the call’s params
 * @returns {Promise<CallBy>}
 */
export async function callBy(turn, name, params) {
  const id = params?._meta?.[USE_ID];
  if (!turn || typeof id !== 'string' || !id || (name !== 'react' && !LOOKS.has(name))) return null;
  const call = await whenCallSeen(turn, id, CALLER_WAIT_MS);
  // The id names the call only if the stream showed it as this tool, still waiting for its answer, and no call named it
  // before: another call’s id, a subagent’s Read or a parent’s Bash, would swap whose the call is.
  if (!call || postboxTool(call.name) !== name || call.state === 'answered' || named.has(call)) return null;
  named.add(call);
  return call.parent ? 'subagent' : 'own';
}
