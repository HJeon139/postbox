// Whether no turn takes an inbox entry yet (server/delivery.mjs), and why. An entry waits while its message’s file still
// uploads (#2064, arriving-uploads.mjs); while it’s a part of the person’s long review send whose last part hasn’t come
// (#2217, review-parts.mjs); while it’s a follow-up for a review’s pictures that no open ask owes, which Delivery’s next
// wake stops (#2581, review-picture-record.mjs); while it’s a reply whose line about a fix waits for Work’s git reads
// (#2869, review-fix-line.mjs); and until the event log has synced it, as it does the person’s answer to a review
// (#2602, server/store-synced.mjs).

import { STALL_MS } from '../shared/review-parts.mjs';
import { waitsForFile } from './arriving-uploads.mjs';
import { waitsForParts } from './review-parts.mjs';
import { followUpOwed } from './review-picture-record.mjs';
import { heardOf } from './store-synced.mjs';

/**
 * @param {{ store: any, waiting: (sessionId: string) => any[], now?: () => number, stallMs?: number, readingFix?: Set<string>, unheard?: Map<string, Promise<void>> }} delivery
 *   now and stallMs: a test’s clock and stall, else the wall’s and STALL_MS @param {any} e
 */
export const heldBack = (delivery, e) =>
  Boolean(delivery.readingFix?.has(e.id) || delivery.unheard?.has(e.id)) ||
  waitsForFile(delivery.store, e) ||
  !followUpOwed(delivery.store, e) ||
  waitsForParts(e, delivery.waiting(e.sessionId), { now: delivery.now?.() ?? Date.now(), stall: delivery.stallMs ?? STALL_MS });

/**
 * What waits for an agent that a turn can take: what the notes that a message waits, the busy nudge and the run clock
 * count. One held back isn’t there to say, and the person can’t remove it. @param {{ store: any, waiting: (sessionId: string) => any[] }} delivery
 * @param {string} sessionId
 */
export const takeable = (delivery, sessionId) => delivery.waiting(sessionId).filter((e) => !heldBack(delivery, e));

/**
 * An entry whose entry.add is held until the event log holds it (server/store-synced.mjs) is unheard: no turn takes it,
 * and its agent isn’t woken for it, until it’s heard, so no turn starts on an answer the person may never have given
 * (#2602). Dropped, it’s in no inbox, and nothing starts. Gives whether it’s held so.
 * @param {import('./delivery.mjs').Delivery} delivery @param {any} entry @param {any} added  its entry.add, as emit() gave it
 * @param {boolean} wake  whether to wake its agent once it’s heard
 */
export function untilHeard(delivery, entry, added, wake) {
  const heard = heardOf(delivery.store, added);
  if (!heard) return false;
  delivery.unheard.set(entry.id, heard);
  heard.then(
    () => {
      delivery.unheard.delete(entry.id);
      if (wake) wakeHeard(delivery, entry.sessionId);
    },
    () => delivery.unheard.delete(entry.id), // dropped with the answer it came with: there’s nothing to start
  );
  return true;
}

/** Run from a promise no one awaits, so a throw is logged, not left unhandled. @param {import('./delivery.mjs').Delivery} delivery @param {string} sessionId */
function wakeHeard(delivery, sessionId) {
  try {
    delivery.wake(sessionId);
  } catch (e) {
    console.error(`Postbox couldn’t start a turn from the person’s answer: ${/** @type {Error} */ (e).message}`);
  }
}
