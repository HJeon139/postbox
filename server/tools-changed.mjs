// An agent whose session resumes after Postbox’s tools changed is told which, so it loads them again (the owner’s rule:
// upgrades heal themselves). A resumed Claude Code agent keeps the tool schemas it loaded in its conversation: after an
// upgrade one still saw start_agent with no `tasks`, said the tool “takes one task per call”, and made three calls, while
// a new agent on the same build saw the new schema (the long room, 18 December 2026). The rule is here for every backend:
// one that reads the list again each turn is only told what changed.

import { createHash } from 'node:crypto';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';

/** Each tool’s name, with a short fingerprint of its whole definition, as this build gives it. */
const SEEN = Object.freeze(Object.fromEntries(TOOL_DEFS.map((d) => [d.name, createHash('sha256').update(JSON.stringify(d)).digest('hex').slice(0, 12)])));

/** What a session keeps of the tools it was given (backendState.toolsSeen). */
export const toolsSeen = () => SEEN;

/** Whether what a session kept is this build’s, so there’s nothing to write. @param {any} se */
export const seesTheseTools = (se) => {
  const was = se?.backendState?.toolsSeen;
  return Boolean(was) && Object.keys(SEEN).length === Object.keys(was).length && Object.keys(SEEN).every((n) => was[n] === SEEN[n]);
};

/**
 * The note for this turn when Postbox’s tools changed since the session last saw them, or ''. A session from before
 * Postbox kept what it saw has run (its backend state has something) and is told they may have changed; a new one is
 * told nothing. A command is its whole prompt, so the note waits for the next turn, as toolsDownNote does.
 * @param {any} se  the session @param {any} message
 */
export function toolsChangedNote(se, message) {
  if (message.slash || typeof message.attach === 'string') return '';
  const state = se?.backendState ?? {};
  const was = state.toolsSeen;
  const load = 'Load them again before you use them, with ToolSearch if that’s how your tools come.';
  if (!was) {
    const ran = Object.keys(state).some((k) => state[k] != null);
    return ran ? `[Postbox] Postbox’s tools may have changed since your session started, so what you have of them may be out of date. ${load}` : '';
  }
  const changed = Object.keys(SEEN)
    .filter((name) => was[name] !== SEEN[name])
    .sort();
  if (!changed.length) return '';
  return `[Postbox] Postbox’s tools changed since your last turn: ${changed.join(', ')}. You started your session with an earlier version, so what you have of them is out of date. ${load}`;
}
