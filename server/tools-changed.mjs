// An agent whose session resumes after Postbox’s tools changed is told so, so it loads them again (the owner’s rule:
// upgrades heal themselves). A resumed Claude Code agent keeps the tool schemas it loaded in its conversation: after an
// upgrade one still saw start_agent with no `tasks`, said the tool “takes one task per call”, and made three calls, while
// a new agent on the same build saw the new schema (the long room, 18 December 2026).
//
// A session keeps one short hash of the tools it was given (backendState.toolsHash). Every session reaches the page, so
// it keeps no more than that: no list of each tool’s, which would ride on every patch of the session. Naming which tools
// changed would need such a list kept privately, a new kind of record in the store, and so a new data format; the
// agent is told its tools changed, and loads again the ones it uses. How it loads one again is its backend’s (each
// adapter’s toolsReload): one given the whole list at each process start, as Codex is, has nothing to load and is told
// nothing.

import { createHash } from 'node:crypto';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';

// permission_prompt is what Claude Code’s CLI calls, never the model (server/mcp.mjs), so a change to it isn’t one the
// agent needs to hear of.
const OFFERED = TOOL_DEFS.filter((d) => d.name !== 'permission_prompt');

/** This build’s tools, as one short hash of their whole definitions: what a session keeps. */
export const TOOLS_HASH = createHash('sha256').update(JSON.stringify(OFFERED)).digest('hex').slice(0, 12);

/**
 * The note for this turn when Postbox’s tools changed since the session last saw them, or ''. A session from before
 * Postbox kept a hash has run (its backend state has something) and is told they may have changed; a new one is told
 * nothing. A command is its whole prompt, so the note waits for the next turn, as toolsDownNote does.
 * @param {any} se  the session @param {any} message
 * @param {string | null | undefined} reload  how its backend loads a tool again; none: it’s given them all each process
 */
export function toolsChangedNote(se, message, reload) {
  if (!reload || message.slash || typeof message.attach === 'string') return '';
  const state = se?.backendState ?? {};
  const was = state.toolsHash;
  if (was === TOOLS_HASH) return '';
  if (was) return `[Postbox] Postbox’s tools changed since your last turn, so what you have of them is out of date. ${reload}`;
  const ran = Object.keys(state).some((k) => state[k] != null);
  return ran ? `[Postbox] Postbox’s tools may have changed since your session started, so what you have of them may be out of date. ${reload}` : '';
}

/**
 * Adds the note to a turn’s message and keeps this build’s hash on the session, returning with it what it took: the
 * hash it replaced, which a turn that never reaches the agent gives back (toolsSeenLost). A command changes nothing.
 * @param {any} se @param {any} message @param {string | null | undefined} reload
 * @param {(patch: object) => void} save  saves to the session’s backend state
 */
export function withToolsChanged(se, message, reload, save) {
  if (message.slash) return message;
  const was = se.backendState?.toolsHash ?? null;
  if (was === TOOLS_HASH) return message;
  const note = toolsChangedNote(se, message, reload);
  save({ toolsHash: TOOLS_HASH });
  const context = note ? [note, ...(message.context ?? [])] : message.context;
  return { ...message, ...(context ? { context } : {}), toolsSeenTaken: { was } };
}

/**
 * Gives the session back the hash a turn replaced when the turn never reached its agent, so the next turn tells it
 * again. Only while the session still holds this build’s hash, so a newer turn’s stands.
 * @param {any} se  the session as stored now @param {{ was: string | null } | null | undefined} took
 * @param {(patch: object) => void} save  saves to the session’s backend state
 */
export function toolsSeenLost(se, took, save) {
  if (took && se?.backendState?.toolsHash === TOOLS_HASH) save({ toolsHash: took.was });
}
