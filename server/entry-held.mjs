// Whether no turn takes an inbox entry yet, for what it carries (server/delivery.mjs): a message whose file still
// uploads (#2064, arriving-uploads.mjs), or a part of the person’s long review send whose last hasn’t come (#2217,
// review-parts.mjs).

import { waitsForFile } from './arriving-uploads.mjs';
import { waitsForParts } from './review-parts.mjs';

/** @param {{ store: any, waiting: (sessionId: string) => any[] }} delivery @param {any} e */
export const heldBack = (delivery, e) => waitsForFile(delivery.store, e) || waitsForParts(e, delivery.waiting(e.sessionId));

/**
 * What waits for an agent that a turn can take: what the notes that a message waits, the busy nudge and the run clock
 * count. One held back isn’t there to say, and the person can’t remove it. @param {{ store: any, waiting: (sessionId: string) => any[] }} delivery
 * @param {string} sessionId
 */
export const takeable = (delivery, sessionId) => delivery.waiting(sessionId).filter((e) => !heldBack(delivery, e));
