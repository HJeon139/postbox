// Whether no turn takes an inbox entry yet, for what it carries (server/delivery.mjs): a message whose file still
// uploads (#2064, arriving-uploads.mjs), a part of the person’s long review send whose last hasn’t come (#2217,
// review-parts.mjs), a follow-up for a review’s pictures that no open ask owes (#2581, review-picture-record.mjs),
// which Delivery’s next wake stops, or a reply whose line about a fix waits for Work’s git reads (#2869,
// review-fix-line.mjs).

import { STALL_MS } from '../shared/review-parts.mjs';
import { waitsForFile } from './arriving-uploads.mjs';
import { waitsForParts } from './review-parts.mjs';
import { followUpOwed } from './review-picture-record.mjs';

/**
 * @param {{ store: any, waiting: (sessionId: string) => any[], now?: () => number, stallMs?: number, readingFix?: Set<string> }} delivery
 *   now and stallMs: a test’s clock and stall, else the wall’s and STALL_MS @param {any} e
 */
export const heldBack = (delivery, e) =>
  Boolean(delivery.readingFix?.has(e.id)) ||
  waitsForFile(delivery.store, e) ||
  !followUpOwed(delivery.store, e) ||
  waitsForParts(e, delivery.waiting(e.sessionId), { now: delivery.now?.() ?? Date.now(), stall: delivery.stallMs ?? STALL_MS });

/**
 * What waits for an agent that a turn can take: what the notes that a message waits, the busy nudge and the run clock
 * count. One held back isn’t there to say, and the person can’t remove it. @param {{ store: any, waiting: (sessionId: string) => any[] }} delivery
 * @param {string} sessionId
 */
export const takeable = (delivery, sessionId) => delivery.waiting(sessionId).filter((e) => !heldBack(delivery, e));
