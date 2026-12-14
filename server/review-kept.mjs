// A review update that changes none of its content, written in place (#2214, designs/review-experience.md, “What a review
// offers”): what’s kept, who is asked, and what its agent is told. Moved out of server/block-update.mjs, which decides
// that an update asks nothing new.

import { changedKeys } from '../shared/block-updates.mjs';
import { answeredBy, verdictsOn, waitsOn } from '../shared/review-states.mjs';
import { namesOf } from '../shared/review-words.mjs';
import { rereview } from './review-rereview.mjs';
import { skipsNamed } from './review-skips.mjs';
import { standsText } from './review-stands.mjs';
import { nextTurn } from './review-turns.mjs';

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
 * its revision, its answer, every verdict, the outcome and where it is kept. On an open review it can answer a reviewer’s
 * comments, which gives that reviewer its turn back (#2221), and it asks one that isn’t required to re-review (#2216); a
 * closed one stays closed and asks no one. The reply says where the review stands; wrote, whether it changed anything;
 * asksNoOne, that no one is asked, which a host’s agent isn’t there to read in the call (remote/turns-tools.mjs). Read
 * before the write, which patches the item in place.
 * @param {any} apps @param {{ where: string, se: () => any, turn: any }} at @param {any} existing @param {any} sent  the update, checked
 * @param {{ now: number, reviews: Record<string, any>, skips: Record<string, any>, required?: any[] }} given  reviews: the
 *   comments of an answer from before they were threads, made so (answerThreads), which would be made again if it weren’t
 *   kept; required: the reviewers it names, for a review that named none
 */
export function keptReview(apps, { where, se, turn }, existing, sent, { now, reviews, skips, required }) {
  const { outcome } = existing.block;
  const block = { ...keptPrevious(sent, existing.block), ...(outcome === undefined ? {} : { outcome }) };
  const wrote = [...changedKeys(block, existing.block), ...skipsNamed(skips)];
  const open = !existing.closed;
  const answered = open ? answeredBy(existing, block.threads ?? []) : null;
  const ask = open ? rereview(apps, se(), { ...existing, required: required ?? existing.required }, { block }, where) : () => [];
  const answers = {
    // Its threads and its reviews are written together: either alone would lose what an old answer said (answerThreads).
    ...(wrote.length || 'reviews' in reviews ? { block, updatedAt: now, ...reviews, ...skips } : {}),
    ...(answered ? { reviews: answered } : {}),
    ...(required ? { required, asked: {} } : {}),
  };
  const next = open ? nextTurn(apps, where, { ...existing, ...answers }, turn) : null;
  const patch = { ...answers, ...next?.patch };
  if (Object.keys(patch).length) apps.threads.patchItem(where, existing.id, patch);
  const asked = [...ask(), ...(next?.ask() ?? [])];
  const it = apps.store.pending.item(where, existing.id);
  const asksNoOne = !asked.length && ['author', null].includes(waitsOn(it));
  return { ok: true, message: keptText(apps.store, it, wrote) + askedText(asked), wrote: wrote.length > 0, asksNoOne };
}

/** Who the update asked again, beside where its review stands. @param {string[]} handles */
const askedText = (handles) => (handles.length ? ` ${namesOf(handles)} ${handles.length > 1 ? 'are' : 'is'} asked to re-review now.` : '');

/**
 * What the agent is told of an update that left its review as it was: what was written, where the review stands, and what
 * would clear a verdict. A cosmetic edit isn’t it, so it isn’t invited to make one.
 * @param {any} store @param {any} it  the review’s item, as written @param {string[]} wrote
 */
function keptText(store, it, wrote) {
  const { block, closed } = it;
  const did = wrote.length ? `Updated the ${wrote.join(', ')} of ${block.id};` : `Nothing in ${block.id} changed, so`;
  const content = block.format === 'app' ? 'the app’s code' : 'its content';
  if (closed)
    return `${did} it’s still closed: ${closed.by === 'person' ? 'the person dismissed it' : 'you withdrew it'}, and nobody was asked. Only a real change to ${content} opens it again. Otherwise say it in a message, or show a new review with a new id.`;
  const stands = standsText(store, it, it.handle);
  const clears = verdictsOn(it, it.revision ?? 1).length ? ` Every verdict on it stands: only a real change to ${content} clears one.` : '';
  return `${did} ${stands[0].toLowerCase()}${stands.slice(1)}${clears}`;
}
