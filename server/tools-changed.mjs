// An agent whose session resumes after Postbox’s tools changed is told so, so it loads them again (the owner’s rule:
// upgrades heal themselves). A resumed Claude Code agent keeps the tool schemas it loaded in its conversation: after an
// upgrade one still saw start_agent with no `tasks`, said the tool “takes one task per call”, and made three calls, while
// a new agent on the same build saw the new schema (the long room, 18 December 2026).
//
// Told only that its tools changed, a resumed agent still used the old schema (0 of 3, against 3 of 3 fresh; #2533), so
// the note names the tools that changed and what each takes now. A session keeps one short hash of the tools it was
// given (backendState.toolsHash) and five hex digits of each one’s (toolsEach). Every session reaches the page, so they
// carry no names and keep one fixed size, whatever the history; a tool whose digits the session doesn’t hold changed.
// A session from before it kept them is told only that its tools changed. How an agent loads one again is its backend’s
// (each adapter’s toolsReload): one given the whole list at each process start, as Codex is, has nothing to load and is
// told nothing.

import { createHash } from 'node:crypto';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';

// permission_prompt is what Claude Code’s CLI calls, never the model (server/mcp.mjs), so a change to it isn’t one the
// agent needs to hear of.
const OFFERED = TOOL_DEFS.filter((d) => d.name !== 'permission_prompt');

const DIGITS = 5;
const digest = (/** @type {unknown} */ x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');

/** This build’s tools, as one short hash of their whole definitions: what a session keeps. */
export const TOOLS_HASH = digest(OFFERED).slice(0, 12);

/** Five hex digits of each tool’s whole definition, one after another. @param {any[]} defs */
export const fingerprints = (defs) => defs.map((d) => digest(d).slice(0, DIGITS)).join('');

/** This build’s fingerprints: what a session keeps beside the hash. */
export const TOOLS_EACH = fingerprints(OFFERED);

/** The note naming the tools a session’s fingerprints don’t hold, with what each takes now, or '' if none. @param {string} seen */
function namedNote(seen) {
  const held = new Set(chunks(seen));
  const mine = chunks(TOOLS_EACH);
  const changed = OFFERED.filter((_d, i) => !held.has(mine[i]));
  if (!changed.length) return '';
  const each = changed.map((d) => `${d.name}, which now takes ${takes(d)}`).join('; ');
  return `[Postbox] These of Postbox’s tools changed since your last turn, so what you have of them is out of date: ${each}.`;
}

/** Fingerprints one by one. @param {string} s */
function chunks(s) {
  const out = [];
  for (let i = 0; i + DIGITS <= s.length; i += DIGITS) out.push(s.slice(i, i + DIGITS));
  return out;
}

/** A tool’s parameters as a list in words. @param {any} def */
function takes(def) {
  const names = Object.keys(def.inputSchema?.properties ?? {});
  if (names.length < 2) return names[0] ?? 'nothing';
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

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
  const named = was && typeof state.toolsEach === 'string' ? namedNote(state.toolsEach) : '';
  if (named) return `${named} ${reload}`;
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
  if (was === TOOLS_HASH) {
    // A session on this build from before Postbox kept fingerprints keeps them now, saying nothing, so the next change
    // of tools can be named to it.
    if (se.backendState?.toolsEach !== TOOLS_EACH) save({ toolsEach: TOOLS_EACH });
    return message;
  }
  const note = toolsChangedNote(se, message, reload);
  save({ toolsHash: TOOLS_HASH, toolsEach: TOOLS_EACH });
  const context = note ? [note, ...(message.context ?? [])] : message.context;
  return { ...message, ...(context ? { context } : {}), toolsSeenTaken: { was, each: se.backendState?.toolsEach ?? null } };
}

/**
 * Gives the session back the hash and fingerprints a turn replaced when the turn never reached its agent, so the next turn tells it
 * again. Only while the session still holds this build’s hash, so a newer turn’s stands.
 * @param {any} se  the session as stored now
 * @param {{ was: string | null, each?: string | null } | null | undefined} took
 * @param {(patch: object) => void} save  saves to the session’s backend state
 */
export function toolsSeenLost(se, took, save) {
  if (took && se?.backendState?.toolsHash === TOOLS_HASH) save({ toolsHash: took.was, toolsEach: took.each ?? null });
}
