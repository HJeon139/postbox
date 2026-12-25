// Who must approve a review (#2221, designs/review-state.md, “Naming them”): the list its author gives as `required`,
// checked against the room and kept on the item, each agent by its persona, so one that takes a handle later doesn’t
// inherit it; and an agent that leaves the conversation, which comes off every list but one it was last on,
// or one where its request for changes stands.

import { PERSON } from '../shared/review-comments.mjs';
import { isRequired, nobodyLeft, personSpoke, requiredOf, reviewState, standOf } from '../shared/review-states.mjs';
import { namesOf } from '../shared/review-words.mjs';
import { cutText } from '../shared/text-parts.mjs';
import { actedAsAuthor } from './block-changes.mjs';
import { standsText } from './review-stands.mjs';
import { nextTurn, noReviewSays, staleNotice, tellAuthor } from './review-turns.mjs';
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
  // A temporary agent that updated it as its author (#2417) is its author too.
  const own = 'required' in named && named.required.find((r) => actedAsAuthor(existing, r.who));
  if (own) return { message: `required names ${own.handle}, which updated ${existing.block.id} as its author, and an author doesn’t approve its own review.` };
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

/** A conversation’s reviews, open or closed, in topic threads too: an agent that leaves reads them once (leaveReviews). @param {any} rt @param {string} conversationId */
function reviewsIn(rt, conversationId) {
  return [...rt.threads.conversationThreads(conversationId)].flatMap((/** @type {string} */ where) =>
    rt.store.pending
      .items(where)
      .filter((/** @type {any} */ it) => it.kind === 'block' && it.block?.type === 'review')
      .map((/** @type {any} */ it) => ({ where, it })),
  );
}

/**
 * A conversation’s open reviews, in topic threads too, from each thread’s index of them (shared/marked-items.mjs,
 * openReviews): a turn start reads them for the pictures it owes (#2581), so what it costs grows with the reviews open
 * now, not the history or every review the conversation had. @param {any} rt @param {string} conversationId
 * @returns {{ where: string, it: any }[]}
 */
export function openReviewsIn(rt, conversationId) {
  return [...rt.threads.conversationThreads(conversationId)].flatMap((/** @type {string} */ where) =>
    rt.store.pending.openReviews(where).map((/** @type {any} */ it) => ({ where, it })),
  );
}

/**
 * The review of this id in a conversation, its topic threads too, open or closed, and where it is: one a session’s own
 * record of its asks names (#2581), found by its id, not by reading the reviews. @param {any} rt @param {string} conversationId
 * @param {string} itemId @returns {{ where: string, it: any } | null}
 */
export function reviewAt(rt, conversationId, itemId) {
  for (const where of rt.threads.conversationThreads(conversationId)) {
    const it = rt.store.pending.item(where, itemId);
    if (it) return { where, it };
  }
  return null;
}

/**
 * An agent leaves the conversation, before it’s stopped, so no author is told to ask it again: it comes off each other
 * review’s list, and whoever is next is asked. The last agent on a list stays on it, marked gone, so the review waits on
 * its author, not on the person (#2545), and so does one whose request for changes stands (#2554). Gone says only that
 * nobody asks it any more: it has left once its removal succeeds, which marks it `left` (reviewerLeft), and only then
 * does who can have the review read again hear of it.
 * @param {any} rt @param {string} conversationId @param {any} se
 */
export function leaveReviews(rt, conversationId, se) {
  for (const { where, it } of reviewsIn(rt, conversationId)) if (it.sessionId !== se.id && isRequired(it, se.personaId)) leaveReview(rt, where, it, se);
}

/** Per runtime, by the agent leaving: the reviews it left whose telling waits until its removal succeeds. @type {WeakMap<any, Map<string, { where: string, itemId: string, revision: number }[]>>} */
const toTell = new WeakMap();

/**
 * A reviewer has left, once its removal succeeded (#2545): each review it’s gone from marks it `left`, so an author that
 * leaves after this tells its starter of it (authorLeft), and one that left before, while the removal had failed, didn’t.
 * Whoever can have each review it left read again hears of it now, once, a retry included, unless the review moved on.
 * @param {any} rt @param {string} conversationId @param {any} se
 */
export function reviewerLeft(rt, conversationId, se) {
  for (const { where, it } of reviewsIn(rt, conversationId)) {
    const own = it.required?.find((/** @type {any} */ r) => r.gone && !r.left && r.who === se.personaId);
    if (own) rt.threads.patchItem(where, it.id, { required: it.required.map((/** @type {any} */ r) => (r === own ? { ...r, left: true } : r)) });
  }
  const held = toTell.get(rt)?.get(se.id) ?? [];
  toTell.get(rt)?.delete(se.id);
  for (const { where, itemId, revision } of held) {
    const it = rt.store.pending.item(where, itemId);
    if (!staleNotice(it, { action: 'left', from: se.handle, revision })) tellLeft(rt, where, it, se);
  }
}

/**
 * An author has left, once its removal succeeded, so one that fails stays with its reviews and its notices as they were
 * (#2545): its own reviews say so and wait on nobody, and one whose reviewer has left is told of to its starter. A
 * reviewer that’s gone but whose removal failed is still here: its retry tells of it (reviewerLeft), so nobody hears it
 * left while it hasn’t, and nobody hears it twice.
 * @param {any} rt @param {string} conversationId @param {any} se
 */
export function authorLeft(rt, conversationId, se) {
  heldForLeave.get(rt)?.delete(se.id); // its leaving tells of those, just below
  for (const { where, it } of reviewsIn(rt, conversationId)) {
    if (it.sessionId !== se.id) continue;
    if (!it.deletedAgent) rt.threads.patchItem(where, it.id, { deletedAgent: true });
    const gone = it.closed || reviewState(it) === 'accepted' || !nobodyLeft(it) ? null : it.required?.find((/** @type {any} */ r) => r.left);
    if (gone) tellStarter(rt, where, it, gone.handle, se);
  }
}

/**
 * Accepted by the agent alone, the review was read, and only changed content clears a verdict: it stays accepted. Else,
 * or once its content changes, nobody is asked and it waits on its author (requiredOf), who is told so it can name
 * another; an author whose review that leaves accepted is told too, since no verdict will say so. Either is told once
 * the agent’s removal succeeds (reviewerLeft).
 * @param {any} rt @param {string} where @param {any} it @param {any} se
 */
function leaveReview(rt, where, it, se) {
  if (it.required.some((/** @type {any} */ r) => r.gone && r.who === se.personaId)) return; // a removal that failed left it already, and its retry tells of it (reviewerLeft)
  const was = reviewState(it);
  const required = listWithout(it, se.personaId);
  const next = nextTurn(rt, where, { ...it, required });
  rt.threads.patchItem(where, it.id, { required, ...next.patch });
  if (it.closed) return;
  next.ask();
  const now = rt.store.pending.item(where, it.id);
  if (reviewState(now) === 'accepted' ? was !== 'accepted' : nobodyLeft(now)) {
    const held = toTell.get(rt) ?? toTell.set(rt, new Map()).get(rt);
    held?.set(se.id, [...(held.get(se.id) ?? []), { where, itemId: it.id, revision: now.revision ?? 1 }]);
  }
}

/** Per runtime, by author: the reviewers that left while it was closing, whose telling its leaving does. @type {WeakMap<any, Map<string, { where: string, itemId: string, from: string, revision: number }[]>>} */
const heldForLeave = new WeakMap();

/**
 * Tells whoever can have the review read again that an agent it required left: its author, or, when the author has left,
 * the agent that started the author, since nobody else can show it again (#2545). An author that’s leaving but still here
 * is told of by its own leaving (leaveReviews), which finds the reviewer gone, so the starter hears it once; if its close
 * fails and it stays, it hears it itself (authorStayed).
 * @param {any} rt @param {string} where @param {any} it @param {any} se  the agent that left
 */
function tellLeft(rt, where, it, se) {
  const author = rt.store.pending.session(it.sessionId);
  if (!author) {
    if (reviewState(it) !== 'accepted') tellStarter(rt, where, it, se.handle, null);
    return;
  }
  if (!rt.delivery.leaving.has(author.id)) return void authorHears(rt, where, it, author, se.handle);
  const byAuthor = heldForLeave.get(rt) ?? heldForLeave.set(rt, new Map()).get(rt);
  byAuthor?.set(author.id, [...(byAuthor.get(author.id) ?? []), { where, itemId: it.id, from: se.handle, revision: it.revision ?? 1 }]);
}

/**
 * An author whose close failed is still here (child-close.mjs): each reviewer that left while it was closing, whose
 * telling its leaving was to do, it hears of now, unless the review moved on since (#2545). @param {any} rt @param {string} authorId
 */
export function authorStayed(rt, authorId) {
  const held = heldForLeave.get(rt)?.get(authorId) ?? [];
  heldForLeave.get(rt)?.delete(authorId);
  for (const { where, itemId, from, revision } of held) {
    const it = rt.store.pending.item(where, itemId);
    if (!staleNotice(it, { action: 'left', from, revision })) authorHears(rt, where, it, rt.store.pending.session(authorId), from);
  }
}

/**
 * The author hears that its reviewer left: woken (tellAuthor), but an author the person just stopped, whose temporary
 * agents close with it (delivery.stopping), reads it at its next turn, as a starter does (tellStarter).
 * @param {any} rt @param {string} where @param {any} it @param {any} author  its session @param {string} from  the handle that left
 */
function authorHears(rt, where, it, author, from) {
  if (!rt.delivery.stopping.has(author.id)) return void tellAuthor(rt, where, it, { from, action: 'left' });
  const left = noReviewSays({ from, blockId: it.block.id, revision: it.revision ?? 1, action: 'left' });
  rt.sessions.tell(author.id, `${left} ${standsText(rt.store, it, author.handle)}`);
}

/**
 * Tells the agent that started a review’s author, which has left or is leaving, that the review’s last required agent
 * left, in either order, since nobody else can show it again (#2545). It starts the starter’s turn, as an agent that
 * left with work unfinished does (child-close.mjs), so an idle one reads it now; but a starter the person just stopped,
 * whose temporary agents are closing with it, reads it at its next turn, as it reads that they were stopped. A starter
 * that won’t have a next turn, as it’s closing or has gone, hands it on up (handoffOf); with no agent left above, the
 * person reads it in the review’s thread, as with an author no agent started.
 * @param {any} rt @param {string} where @param {any} it @param {string} reviewer  the handle that left @param {any} author  its session, while still here
 */
function tellStarter(rt, where, it, reviewer, author) {
  const { to, passed } = handoffOf(rt, where, it, author);
  const left = `${namesOf([it.handle, ...passed])} ${passed.length ? 'have' : 'has'} left too`;
  const head = `${reviewer}, which ${it.handle}’s review “${it.block.id}” required, left the conversation, and ${left}, so nobody will review it.`;
  if (!to) {
    const text = `${head} If what it shows still needs a review, ask an agent to show it again, naming another reviewer.`;
    return void rt.threads.addItem(where, { kind: 'system', variant: 'child-gone', text });
  }
  const text = `${head} If what it shows still needs a review, show it again yourself, naming another reviewer.`;
  if (rt.delivery.stopping.has(to.id)) rt.sessions.tell(to.id, text);
  else rt.delivery.send({ sessionId: to.id, threadId: where, source: 'check', text, message: { kind: 'notice', text } });
}

/**
 * Who hears for an agent that left, that nobody will review what it showed (tellStarter) or what it left unread
 * (unread-left.mjs, #2553): the agent that started it, the author here, or, while that one is closing (it takes no
 * entry, delivery.mjs) or has gone, the agent that started it, and so on up, by the conversation’s record of who
 * closed one that’s gone; null once none is left, or the author had none. passed: the handles of the starters it went past.
 * @param {any} rt @param {string} where @param {any} it @param {any} author
 * @returns {{ to: any, passed: string[] }}
 */
export function handoffOf(rt, where, it, author) {
  let next = starterOf(rt, where, it, author);
  /** @type {string[]} */
  const passed = [];
  // A starter that has gone is looked up in the conversation’s record of who closed it; a name already passed ends a loop.
  while (next.se ? rt.delivery.leaving.has(next.se.id) : next.handle && !passed.includes(next.handle)) {
    const name = next.se?.handle ?? next.handle;
    passed.push(name);
    next = next.se ? byPersona(rt, rt.store.pending.persona(next.se.personaId)) : starterOf(rt, where, { handle: name }, null);
  }
  return { to: next.se, passed };
}

/**
 * The agent that started a temporary author, by its persona while the author is still here, and by the conversation’s
 * record of who closed it once it’s gone (child-close.mjs). se: it, while it’s here; handle: its name, when it’s known.
 * @param {any} rt @param {string} where @param {any} it @param {any} author
 * @returns {{ se: any, handle: string | null }}
 */
function starterOf(rt, where, it, author) {
  if (author) return byPersona(rt, rt.store.pending.persona(author.personaId));
  const conv = rt.threads.conversationToWrite(where);
  const handle = rt.store.pending.thread(conv)?.closed?.[it.handle]?.by || null;
  const se = handle && rt.sessions.pendingIn(conv).find((/** @type {any} */ s) => s.handle === handle && !s.retiredFork);
  return { se: se || null, handle };
}

/** The agent that started a temporary agent, by its persona. @param {any} rt @param {any} persona @returns {{ se: any, handle: string | null }} */
function byPersona(rt, persona) {
  const child = persona?.child;
  if (!child?.by) return { se: null, handle: null };
  const se = rt.store.pending.session(child.by) ?? null;
  return { se, handle: se?.handle ?? rt.store.pending.persona(child.parent)?.handle ?? null };
}

/**
 * A review’s list once an agent on it leaves. One whose request for changes stands stays on it, marked gone, so the
 * approvals of the others don’t accept the review over it (#2554), until its author answers it (requiredFrom). Any other
 * comes off while someone on the list is still here. The last one stays, marked gone, so the review waits on its author
 * and not on the person (#2545), and an approval it gave stands. One gone before, whose request was answered since, is
 * done: it isn’t someone left. @param {any} it @param {string} who  the persona that leaves
 */
function listWithout(it, who) {
  const counted = requiredOf(it);
  const list = it.required.filter((/** @type {any} */ r) => counted.includes(r));
  const others = list.filter((/** @type {any} */ r) => r.who !== who);
  // From standOf, which reads a closed review too: it goes on saying how it ended.
  const asks = standOf(it).each.some((/** @type {any} */ r) => r.who === who && r.stands === 'request_changes');
  if (!asks && others.some((/** @type {any} */ r) => !r.gone)) return others;
  return list.map((/** @type {any} */ r) => (r.who === who ? { ...r, gone: true } : r));
}
