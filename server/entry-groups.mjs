// Which of an agent's waiting entries one turn takes together (delivery.mjs, take): those given a turn of their own, and
// the ones on one block that go as one message.

import { plainMessage } from './turn-batch.mjs';

/**
 * An entry given to a turn of its own until Turns builds input from entries (step 3’s PR 4): one that carries a message
 * other than a plain one, such as an answer’s event or a lint turn, whose kind its turn keeps; and an app’s event.
 * @param {{ source?: string, message?: any }} e
 */
export const alone = (e) => e.source === 'event' || (Boolean(e.message) && !plainMessage(e.message));

/** The sources whose entries on one block one turn takes together (sameBlockAnswer). */
const BY_BLOCK = new Set(['answer', 'rereview']);
/**
 * Whether e is another entry on the block lead points at, of the same source, as an event: the person’s answers on a
 * review, which takes more than one send (#2215), or a reviewer’s re-reviews of it (#2216). The ones its agent hasn’t
 * read are taken by one turn, which reads them in the order sent (designs/review-experience.md, decisions 7 and 8).
 * @param {any} lead @param {any} e
 */
export const sameBlockAnswer = (lead, e) =>
  BY_BLOCK.has(lead.source) &&
  e.source === lead.source &&
  Boolean(lead.itemId) &&
  e.itemId === lead.itemId &&
  e.message?.kind === 'event' &&
  lead.message?.kind === 'event';

/**
 * Whether an entry is what the person did on a review: a send, a correction of one, or its Dismiss, which a send’s turn
 * would otherwise mark read with it. A later send doesn’t say it again, as a later answer to another block does (#2215).
 * @param {any} e @param {any} it  the item it points at
 */
export const onReview = (e, it) => e.source === 'answer' && it?.block?.type === 'review';
