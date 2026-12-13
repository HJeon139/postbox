// A review update that changes none of its content, written in place (#2214, designs/review-experience.md, “What a review
// offers”): what’s kept, who is asked, and what its agent is told. Moved out of server/block-update.mjs, which decides
// that an update asks nothing new.

import { changedKeys } from '../shared/block-updates.mjs';
import { rereview } from './review-rereview.mjs';
import { pastWithout } from './review-revisions.mjs';
import { skipsNamed } from './review-skips.mjs';

/**
 * A review update written in place isn’t a revision (#2214), so the diff the person reads stays the revision’s, the
 * text before it, whatever previous the update sent or left out: an author replying in threads re-sends the block
 * without it. @param {any} block  the update @param {any} was  the block as it is
 */
function keptPrevious(block, was) {
  if (block.previous === was.previous) return block;
  const { previous: _p, ...rest } = block;
  return was.previous === undefined ? rest : { ...rest, previous: was.previous };
}

/**
 * An update to a review that changes none of its content, whatever state it’s in: what differs is written in place, with
 * its revision, its answer, every verdict, the outcome and where it is kept. An open review asks a reviewer whose
 * comment it addresses to re-review (#2216), and one a resend still owes; a closed one stays closed and asks no one.
 * The reply says which, and what would ask again; asksNoOne, that the person isn’t asked, which a host’s agent isn’t
 * there to read in the call (remote/turns-tools.mjs). Read before the write, which patches the item in place.
 * @param {any} apps @param {{ where: string, se: () => any }} at @param {any} existing @param {any} sent  the update, checked
 * @param {{ now: number, reviews: Record<string, any>, skips: Record<string, any> }} given  reviews: the comments of an
 *   answer from before they were threads, made so (answerThreads), which would be made again if it weren’t kept
 */
export function keptReview(apps, { where, se }, existing, sent, { now, reviews, skips }) {
  const { outcome } = existing.block;
  const block = { ...keptPrevious(sent, existing.block), ...(outcome === undefined ? {} : { outcome }) };
  const wrote = [...changedKeys(block, existing.block), ...skipsNamed(skips)];
  const { closed, answered } = existing;
  const ask = closed ? () => [] : rereview(apps, se(), existing, { block }, where);
  if (wrote.length) apps.threads.patchItem(where, existing.id, { block, updatedAt: now, ...reviews, ...skips, ...pastWithout(existing, block) });
  const asked = ask().map((h) => ` @${h} is asked to re-review now.`);
  return { ok: true, message: `${keptText(block, wrote, { closed, answered })}${asked.join('')}`, asksNoOne: Boolean(closed || answered) };
}

/**
 * What the agent is told of an update that left its review as it was: what was written, where the review stands, and what
 * would ask again. A cosmetic edit isn’t it, so it isn’t invited to make one.
 * @param {any} block @param {string[]} wrote @param {{ closed: any, answered: boolean }} was
 */
function keptText(block, wrote, { closed, answered }) {
  const did = wrote.length ? `Updated the ${wrote.join(', ')} of ${block.id};` : `Nothing in ${block.id} changed, so`;
  const content = block.format === 'app' ? 'the app’s code' : 'its content';
  if (closed)
    return `${did} it’s still closed: ${closed.by === 'person' ? 'the person dismissed it' : 'you withdrew it'}, and nobody was asked. Only a real change to ${content} opens it again. Otherwise say it in a message, or show a new review with a new id.`;
  if (answered)
    return `${did} it stays answered, and every verdict on it stands. Only a real change to ${content} asks the person again. If you need them now, say it in a message.`;
  return wrote.length
    ? `${did} it still waits on the person as it was, since nothing they’d answer changed.`
    : `${did} it still waits on the person as it was.`;
}
