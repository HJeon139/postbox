// Whether no turn takes an inbox entry yet, for what it carries (server/delivery.mjs): a message whose file still
// uploads (#2064, arriving-uploads.mjs), or a part of the person’s long review send whose last hasn’t come (#2217,
// review-parts.mjs).

import { waitsForFile } from './arriving-uploads.mjs';
import { waitsForParts } from './review-parts.mjs';

/** @param {{ store: any, waiting: (sessionId: string) => any[] }} delivery @param {any} e */
export const heldBack = (delivery, e) => waitsForFile(delivery.store, e) || waitsForParts(e, delivery.waiting(e.sessionId));
