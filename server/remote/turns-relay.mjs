// A turn left running under an older Postbox on its host (#759): a step says when the host can’t relay it or lost its
// relay, and a lost relay also ends the turn’s open prompt cards for good (designs/759-adopt-old-turns.md, “The design:
// B relays A’s turns”).

import { openCards } from './turns-prompt-cards.mjs';
import { endCard } from './turns-prompts.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */

/** The step of a turn that was never relayed. @param {string} version @param {string} host */
export const relayOffText = (version, host) =>
  `This turn started under Postbox ${version} on ${host}. Its blocks, messages and questions after the update can’t reach this conversation.`;
/** The step of a turn whose relay ended while it ran. @param {string} version @param {string} host */
export const relayLostText = (version, host) =>
  `Postbox lost its link to Postbox ${version} on ${host}, which this turn runs under. A question or block it sent meanwhile may not have arrived.`;
/** What a card says when its turn’s relay ended. */
export const RELAY_LOST_CARD = 'Postbox lost its link to the Postbox version this turn runs under, so this can’t be answered any more.';

/**
 * @param {RemoteTurns} rts @param {string} hostId
 * @param {{ turn: string, version: string, state: 'off' | 'lost' }} m
 */
export function onRelay(rts, hostId, m) {
  const host = rts.rt.s.hosts?.[hostId]?.name ?? 'its host';
  const label = m.state === 'off' ? relayOffText(m.version, host) : relayLostText(m.version, host);
  // One step for each state: a relay lost twice says so once.
  rts.byTurn.get(m.turn)?.step?.({ id: `relay-${m.state}-${m.turn}`, label, state: 'failed' });
  if (m.state !== 'lost') return;
  for (const card of openCards(rts, m.turn)) endCard(rts, card, 'expired', RELAY_LOST_CARD, rts.now());
}
