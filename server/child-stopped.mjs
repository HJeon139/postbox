// A temporary agent whose turn was stopped leaves the room as that turn’s process goes (#2548).

import { closeChild } from './child-close.mjs';
import { staysStopped } from './child-stay.mjs';

/**
 * A stopped turn is gone: a child leaves with it, before its inbox could start it another, such as for what an agent of its
 * own found meanwhile, which goes on to the agent above instead. A person’s Stop on a child ends its task, but not one for
 * a permission taken away: it goes on (goOnNarrowed). A Stop by the one that closes it is already that.
 * @param {any} rt @param {any} turn @returns {boolean}  whether its agent is leaving
 */
export function leaveStopped(rt, turn) {
  const se = rt.store.pending.session(turn.sessionId);
  const persona = se && rt.store.pending.persona(se.personaId);
  if (!persona?.child) return false;
  // One Postbox stopped on its host, which heard nothing more from it, isn’t the person’s Stop.
  const { state, rtTurn, message } = se.remoteTurn ?? {};
  if (turn.stopReason === 'send-now' || turn.narrowed || rt.closing) return rt.delivery.leaving.has(se.id);
  if (staysStopped(persona) && state !== 'hung') return false; // one that stayed after its result stops its turn, not itself (#2594)
  if (state === 'hung' && rtTurn === turn.id) void closeChild(rt, se, persona, 'failed', message);
  else void closeChild(rt, se, persona, 'stopped');
  return true;
}
