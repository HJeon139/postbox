// Which of an agent's waiting entries one turn takes together (delivery.mjs, take): those given a turn of their own, and
// the ones on one block that go as one message.

import { plainMessage } from './turn-batch.mjs';

/**
 * An entry given to a turn of its own until Turns builds input from entries (step 3’s PR 4): one that carries a message
 * other than a plain one, such as an answer’s event or a lint turn, whose kind its turn keeps; and an app’s event.
 * @param {{ source?: string, message?: any }} e
 */
export const alone = (e) => e.source === 'event' || (Boolean(e.message) && !plainMessage(e.message));

/**
 * Whether e is another of the person’s answers on the block lead answers, as an event (#2215): a review takes more than
 * one send, and the sends its agent hasn’t read are taken by one turn, which reads them in the order sent
 * (designs/review-experience.md, decision 7). @param {any} lead @param {any} e
 */
export const sameBlockAnswer = (lead, e) =>
  lead.source === 'answer' &&
  e.source === 'answer' &&
  Boolean(lead.itemId) &&
  e.itemId === lead.itemId &&
  e.message?.kind === 'event' &&
  lead.message?.kind === 'event';

/**
 * Whether an entry is what the person said in a review: a send, or a correction of one. A later send doesn’t say it
 * again, as a later answer to another block does (#2215). @param {any} e
 */
export const reviewWords = (e) =>
  e.source === 'answer' && e.message?.kind === 'event' && (Array.isArray(e.message.event?.values?.comments) || e.message.event?.action === 'correct');
