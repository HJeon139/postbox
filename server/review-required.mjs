// Who must approve a review (#2221, designs/review-state.md, “Naming them”): the list its author gives as `required`,
// checked against the room and kept on the item, each agent by its persona, so one that takes a handle later doesn’t
// inherit it; and an agent that leaves the conversation, which comes off every list.

import { PERSON } from '../shared/review-comments.mjs';
import { isRequired, personSpoke, requiredOf, reviewState, standing } from '../shared/review-states.mjs';
import { namesOf } from '../shared/review-words.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { nextTurn, tellAuthor } from './review-turns.mjs';
import { personAsked } from './turn-marks.mjs';

/** The most names a list holds, as the catalog says it (shared/catalog.mjs). */
const NAMES = 50;

/**
 * The list out of a block an agent sends, before anything compares or stores the block.
 * @param {any} block @returns {{ block: any, names: any }}  names: null when it gives none
 */
export function takeRequired(block) {
  if (block?.type !== 'review' || block.required === undefined) return { block, names: null };
  const { required, ...rest } = block;
  return { block: rest, names: required };
}

/** The other agents in an author’s conversation, whom its review may name. @param {any} apps @param {any} author @returns {any[]} */
const othersHere = (apps, author) =>
  apps.sessions.pendingIn(apps.threads.conversationToWrite(author.threadId)).filter((/** @type {any} */ s) => !s.retiredFork && s.id !== author.id);

/** @param {any[]} here */
const canName = (here) => `It can name ${namesOf([...here.map((s) => s.handle), '“you” for the person'])}.`;

/**
 * Who must approve a new review: those it names; nobody named, the person, when they asked for this turn or are alone
 * with its author. In a turn they didn’t ask for, with other agents here, that was a guess, and it left a status update
 * waiting on a person who was away (#1613): the author is asked who decides. `wakes`: a host’s agent, which already read
 * “sent”, is woken to hear it, or the work would stop there (server/remote/turns-tools.mjs).
 * @param {any} apps @param {any} author  its session @param {any} names  null for none @param {any} turn
 * @returns {{ required: any[] } | { message: string, wakes?: boolean } | null}
 */
export function newReviewers(apps, author, names, turn) {
  if (names !== null) return namedReviewers(apps, author, names);
  const here = personAsked(turn) ? [] : othersHere(apps, author);
  if (!here.length) return null;
  return {
    wakes: true,
    message: `This review doesn’t say who must approve it, and the person didn’t ask for this turn. Set required: an agent for what an agent can judge, “you” for what only the person can decide. ${canName(here)} If nobody needs to approve it, as with a status update, write it as a message.`,
  };
}

/**
 * The reviewers a list names, agents in its order and the person last, or why it can’t be one. A name is read without
 * its @, in any case. @param {any} apps @param {any} author  its session @param {any} names
 * @returns {{ required: { who: string, handle?: string }[] } | { message: string }}
 */
export function namedReviewers(apps, author, names) {
  const here = othersHere(apps, author);
  const can = canName(here);
  if (!Array.isArray(names) || names.length > NAMES || names.some((n) => typeof n !== 'string'))
    return { message: `required is a list of up to ${NAMES} names, such as ["${here[0]?.handle ?? 'critic'}", "you"]. ${can}` };
  if (!names.length) return { message: `required names no one. ${can} Left out, it’s the person alone.` };
  const found = new Map();
  for (const given of names) {
    const name = given.trim().replace(/^@/, '').toLowerCase();
    const se = here.find((/** @type {any} */ s) => s.handle.toLowerCase() === name);
    if (name === PERSON) found.set(PERSON, { who: PERSON });
    else if (se) found.set(se.personaId, { who: se.personaId, handle: se.handle });
    else if (name === author.handle.toLowerCase()) return { message: `required names you, and an author doesn’t approve its own review. ${can}` };
    else return { message: `required names “${cutText(given, 60)}”, who isn’t in this conversation. ${can}` };
  }
  const you = found.get(PERSON);
  found.delete(PERSON);
  return { required: [...found.values(), ...(you ? [you] : [])] };
}

/**
 * What an update’s list does: added to a review that had none, until the person has sent anything on it; else the same
 * names say nothing, and other names are left out with a note, the rest of the update standing. A list that can’t be
 * one refuses the update. @param {any} apps @param {any} author @param {any} existing  the review’s item @param {any} names
 * @returns {{ required?: any[], note?: string, message?: string }}
 */
export function addRequired(apps, author, existing, names) {
  if (names === null) return {};
  const named = namedReviewers(apps, author, names);
  if (!existing.required && !personSpoke(existing)) return named;
  const now = requiredOf(existing);
  const whos = (/** @type {any[]} */ list) =>
    list
      .map((r) => r.who)
      .sort()
      .join();
  if ('required' in named && [now, existing.required ?? now].some((list) => whos(list) === whos(named.required))) return {};
  return {
    note: ` ${existing.block.id} still requires ${listed(now)}: a review’s list doesn’t change. To change it, withdraw this review and show a new one.`,
  };
}

/** Reviewers as an agent reads them: “critic, perf and the person”. @param {{ who: string, handle?: string }[]} list */
const listed = (list) => namesOf(list.map((r) => (r.who === PERSON ? 'the person' : (r.handle ?? ''))));

/**
 * An agent leaves the conversation, before it’s stopped, so no author is told to ask it again: its own reviews, in topic
 * threads too, say so and wait on nobody; it comes off each other review’s list, and one left with nobody requires the
 * person, unless it was accepted already. Whoever is next is asked. An author whose review that accepts hears it, since no verdict will say so.
 * @param {any} rt @param {string} conversationId @param {any} se
 */
export function leaveReviews(rt, conversationId, se) {
  for (const where of rt.threads.conversationThreads(conversationId))
    for (const it of [...rt.store.pending.items(where)]) {
      if (it.kind !== 'block' || it.block?.type !== 'review') continue;
      if (it.sessionId === se.id) {
        if (!it.deletedAgent) rt.threads.patchItem(where, it.id, { deletedAgent: true });
      } else if (isRequired(it, se.personaId)) leaveReview(rt, where, it, se);
    }
}

/** @param {any} rt @param {string} where @param {any} it @param {any} se */
function leaveReview(rt, where, it, se) {
  const was = reviewState(it);
  const required = listWithout(it, se.personaId, was);
  const next = nextTurn(rt, where, { ...it, required });
  rt.threads.patchItem(where, it.id, { required, ...next.patch });
  if (it.closed) return;
  next.ask();
  const now = rt.store.pending.item(where, it.id);
  if (was !== 'accepted' && reviewState(now) === 'accepted') tellAuthor(rt, where, now, { from: se.handle, action: 'left' });
}

/**
 * A review’s list once an agent on it leaves. Its request for changes outlives it (#2554): it stays, marked as gone,
 * until its author answers the request (requiredOf), so the approvals left don’t accept the review over it. Otherwise
 * it comes off, and an empty list requires the person; but accepted by it alone, the review was read, and only changed
 * content clears a verdict, so it stays accepted, the agent marked as gone, and once the content changes the person is
 * required in its place. @param {any} it @param {string} who @param {string} was  the review’s state before
 */
function listWithout(it, who, was) {
  // Only the entries that still count: one gone before whose request was since answered is done, not someone left.
  const live = requiredOf(it);
  const counted = it.required.filter((/** @type {any} */ r) => live.includes(r));
  const own = counted.find((/** @type {any} */ r) => r.who === who);
  const gone = { ...own, gone: true };
  if (standing(it, who) === 'request_changes') return counted.map((/** @type {any} */ r) => (r === own ? gone : r));
  const left = counted.filter((/** @type {any} */ r) => r !== own);
  if (left.length) return left;
  return [was === 'accepted' ? gone : { who: PERSON }];
}
