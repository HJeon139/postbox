// Temporary agents, arranged past Runtime’s facade for tests/arrange.mjs, which exports what this one does.

import { armIdle, IDLE_MS } from '../server/child-stay.mjs';

/** @typedef {import('../server/runtime.mjs').Runtime} Runtime */

/**
 * A staying temporary agent’s day with no turn is over: its idle time moves back past the day, and its idle end is set
 * again from it, as a restart sets it (server/child-stay.mjs). @param {Runtime} rt @param {string} sessionId
 */
export function idleDayOver(rt, sessionId) {
  rt.personas.markChild(rt.store.pending.session(sessionId).personaId, { idleSince: Date.now() - IDLE_MS - 1 });
  armIdle(rt, sessionId);
}
