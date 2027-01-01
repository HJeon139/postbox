// An agent whose session resumes after Postbox’s tools changed is told which ones, and what each takes now, so it loads
// them again (designs/architecture/agent-setup.md, “When Postbox’s tools change”). Every session reaches the page in
// /api/state, and what it keeps rides on each session.patch that changes backendState, so it keeps no names: one short
// hash of all the tools (toolsHash) and five hex digits of each one’s whole definition (toolsEach), one size whatever
// the history. A tool of this build whose digits the session doesn’t hold changed.

import { createHash } from 'node:crypto';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';

// permission_prompt is what Claude Code’s CLI calls, never the model (server/mcp.mjs), so a change to it isn’t one the
// agent needs to hear of.
const OFFERED = TOOL_DEFS.filter((d) => d.name !== 'permission_prompt');

const digest = (/** @type {unknown} */ x) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const DIGITS = 5;
// A note is in every resumed turn’s input, so it names this many tools at most and counts the rest.
const NAMED = 5;

/** This build’s tools, as one short hash of their whole definitions: what a session keeps. */
export const TOOLS_HASH = digest(OFFERED).slice(0, 12);

/** Five hex digits of each tool’s whole definition, one after another. @param {any[]} defs */
export const fingerprints = (defs) => defs.map((d) => digest(d).slice(0, DIGITS)).join('');

/** This build’s fingerprints: what a session keeps beside the hash. */
export const TOOLS_EACH = fingerprints(OFFERED);

/**
 * The note naming this build’s tools whose fingerprints a session doesn’t hold, and what each takes now, or '' when it
 * holds them all: a tool only removed, or only moved, is nothing the agent can call.
 * @param {string} seen  the session’s fingerprints
 */
function namedNote(seen) {
  const held = new Set();
  for (let i = 0; i + DIGITS <= seen.length; i += DIGITS) held.add(seen.slice(i, i + DIGITS));
  const changed = OFFERED.filter((_d, i) => !held.has(TOOLS_EACH.slice(i * DIGITS, (i + 1) * DIGITS)));
  if (!changed.length) return '';
  const each = changed.slice(0, NAMED).map((d) => `${d.name}, which now takes ${takes(d)}`);
  if (changed.length > NAMED) each.push(`and ${changed.length - NAMED} more`);
  return `[Postbox] Postbox’s tools changed since your last turn, and what you have of these is out of date: ${each.join('; ')}. Call them as they are now, not as your earlier calls did.`;
}

/** A tool’s parameters, in words. @param {any} def */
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
 * Adds the note to a turn’s message and keeps this build’s hash and fingerprints on the session, returning with it what
 * it took: those it replaced, which a turn that never reaches the agent gives back (toolsSeenLost). A command changes
 * nothing.
 * @param {any} se @param {any} message @param {string | null | undefined} reload
 * @param {(patch: object) => void} save  saves to the session’s backend state
 */
export function withToolsChanged(se, message, reload, save) {
  if (message.slash) return message;
  const was = se.backendState?.toolsHash ?? null;
  const each = se.backendState?.toolsEach ?? null;
  if (was === TOOLS_HASH) {
    // A session on this build from before Postbox kept fingerprints keeps them now, saying nothing, so the next change
    // can be named to it.
    if (each !== TOOLS_EACH) save({ toolsEach: TOOLS_EACH });
    return message;
  }
  const note = toolsChangedNote(se, message, reload);
  save({ toolsHash: TOOLS_HASH, toolsEach: TOOLS_EACH });
  const context = note ? [note, ...(message.context ?? [])] : message.context;
  return { ...message, ...(context ? { context } : {}), toolsSeenTaken: { was, each } };
}

/**
 * Gives the session back the hash and fingerprints a turn replaced when the turn never reached its agent, so the next
 * turn tells it again, naming the same tools. Only while the session still holds this build’s hash, so a newer turn’s
 * stands.
 * @param {any} se  the session as stored now
 * @param {{ was: string | null, each?: string | null } | null | undefined} took
 * @param {(patch: object) => void} save  saves to the session’s backend state
 */
export function toolsSeenLost(se, took, save) {
  if (took && se?.backendState?.toolsHash === TOOLS_HASH) save({ toolsHash: took.was, toolsEach: took.each ?? null });
}
