// Turns’ one port into waiting code (designs/architecture/services.md, “Delivery and Turns, built as the inbox”,
// Turns: “Calls into waiting code”): until the permission layer goes and Asks is built, a turn asks the person, records
// a refusal, expires its permission cards and reads or releases what the person needs only through these calls.
// The composition root builds it with the Runtime and hands it to Turns as `asks`.

import { keptBlock, keptTurns, lastingNeed, needAtStart, nextNeed, releaseNeed, stateFor } from './card-needs.mjs';

/** @param {any} rt */
export function asksPort(rt) {
  return {
    /** A turn’s tool call asks the person: a permission card, or the harness’s own question. @param {string} sessionId @param {any} req */
    requestPermission: (sessionId, req) => rt.requestPermission(sessionId, req),
    /** A refusal the harness made on its own, as a card that offers Always allow. @param {any} turn @param {any} d */
    recordDenial: (turn, d) => rt.recordDenial(turn, d),
    /**
     * Every permission card the agent’s turn waits on expires: at the turn’s end, or at Stop, with what the card is told
     * and who stopped it. @param {string} sessionId @param {string} [message] @param {object} [patch]
     * @param {(wait: any) => boolean} [keep]  the cards that don’t
     */
    expirePermissions(sessionId, message, patch = {}, keep = () => false) {
      for (const [id, w] of rt.permissionWaits) if (w.sessionId === sessionId && !keep(w)) rt.settlePermission(id, 'expired', message, {}, patch);
    },
    /** The block a turn that didn’t move on kept, in whichever of the agent’s threads it is (#647). @param {any} se */
    keptBlock: (se) => keptBlock(rt, se),
    /** The turns still asking the person something, which a turn that doesn’t move on keeps. @param {any} se */
    keptTurns: (se) => keptTurns(rt, se),
    /** The need a turn starts with, given whether it’s the person moving on. @param {any} se @param {boolean} movesOn */
    needAtStart: (se, movesOn) => needAtStart(rt, se, movesOn),
    /** @param {any} se @param {string} itemId @param {string} [busy] @param {{ turnIds?: string[] }} [opts] */
    releaseNeed: (se, itemId, busy, opts) => releaseNeed(rt, se, itemId, busy, opts),
    /** @param {any} se @param {{ turnIds?: string[], keep?: string|null }} [opts] */
    nextNeed: (se, opts) => nextNeed(rt, se, opts),
    /** What still waits until answered, once no turn’s cards count. @param {any} se */
    lastingNeed: (se) => lastingNeed(rt, se),
    stateFor,
  };
}
