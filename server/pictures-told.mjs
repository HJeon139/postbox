// Whether an agent knows that the pictures it makes and opens are shown (opened-pictures.mjs): only then are they. Its
// harness’s session is told once (adapters/guide-look.mjs), and again after a compaction, which may fold the line away.

import { saveBackendState } from './store-outage.mjs';

/** What the adapter saved for the turn’s session, with what waits for the store. @param {any} rt @param {any} turn */
const stateOf = (rt, turn) => ({
  ...((rt.store.pending.session(turn.sessionId) ?? rt.s.sessions[turn.sessionId])?.backendState ?? {}),
  ...(rt.backendWait.get(turn.sessionId) ?? {}),
});

/** Whether the harness’s session these belong to was told, in an earlier turn. @param {{ claudeSessionId?: string | null, picturesTold?: string | null }} state */
export const toldBefore = (state) => Boolean(state.picturesTold) && state.picturesTold === state.claudeSessionId;

/** Whether the turn’s agent knows: this turn’s message told it, or an earlier one of the session’s. @param {any} rt @param {any} turn */
export const toldOfPictures = (rt, turn) => turn.picturesTold === true || toldBefore(stateOf(rt, turn));

/** Kept for the session’s later turns as this one ends. One that failed or was stopped may not have reached it, so it’s told again. @param {any} rt @param {any} turn @param {any} err */
export function keepTold(rt, turn, err) {
  const id = stateOf(rt, turn).claudeSessionId;
  if (turn.picturesTold && !err && id) saveBackendState(rt, turn.sessionId, { picturesTold: id });
}

/** A compaction. @param {any} rt @param {any} turn */
export function forgetTold(rt, turn) {
  turn.picturesTold = false;
  if (stateOf(rt, turn).picturesTold) saveBackendState(rt, turn.sessionId, { picturesTold: null });
}
