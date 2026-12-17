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
 * What a turn takes with a lead given a turn of its own (alone), in order: the lead, then the person’s sends on its block
 * that wait right after it, which take one turn together (#2215), each still its own entry, with nothing else that
 * arrived between them passed over; and Postbox’s notices, which ride it, as any turn. A reviewer’s re-reviews all read
 * the block as it is now, so one turn takes every one, whatever came between (#1975), and so for its author with the
 * reviews of it: thirty that waited took thirty turns, most over what later revisions had settled (#2417).
 * Reviews join it up to a turn’s size, as messages do: twenty long ones made a turn of 219,000 characters.
 * @param {any} lead @param {any[]} waiting  the agent’s waiting entries, oldest first, the lead among them
 * @param {{ budget?: number, sizeOf?: (e: any) => number }} [room]  the characters a turn’s entries may take, and what one takes
 */
export function takenWithAlone(lead, waiting, { budget = Number.POSITIVE_INFINITY, sizeOf = () => 0 } = {}) {
  const same = [];
  let left = lead.source === 'review' ? budget - sizeOf(lead) : Number.POSITIVE_INFINITY;
  for (const e of waiting.slice(waiting.indexOf(lead) + 1)) {
    if (sameBlockAnswer(lead, e)) {
      left -= sizeOf(e);
      if (left < 0) break; // and those after it, so they’re read in the order sent
      same.push(e);
    } else if (e.source !== 'notice' && !AS_IT_IS.has(lead.source)) break;
  }
  // A slash command is its whole prompt (adapters/guide.mjs, formatMessage), so notices wait for the next turn.
  const notes = lead.message?.slash ? [] : waiting.filter((e) => e.source === 'notice');
  return [lead, ...same, ...notes];
}

/** The sources whose entries on one block one turn takes together (sameBlockAnswer). */
const BY_BLOCK = new Set(['answer', 'rereview', 'review']);
/** Those whose agent reads the block as it is now, so what came between them changes nothing. */
const AS_IT_IS = new Set(['rereview', 'review']);
/**
 * Whether e is another entry on the block lead points at, of the same source, as an event: the person’s answers on a
 * review, which takes more than one send (#2215), a reviewer’s re-reviews of it (#2216), or agents’ reviews of it (#2417). The ones its agent hasn’t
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
