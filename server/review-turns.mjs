// Whose turn a review is, and asking them (#2221, designs/review-state.md, “Whose turn it is, and asking”). nextTurn is the
// one function that asks, whatever moved the turn: a review shown or updated, a verdict, the person’s send, an agent
// removed. It asks each reviewer once for a turn, agents by an entry in their inbox and the person by a signal Asks
// listens to. checkAsks is the one that finds an ask that came to nothing, from the state, so it doesn’t matter how it
// ended. Functions take the Runtime, or the Apps service, first; both read the review as written, held writes included.

import { PERSON } from '../shared/review-comments.mjs';
import { dueNow, isRequired, owes, reviewState } from '../shared/review-states.mjs';
import { countWake, REVIEW_STOPPED } from './chain-stop.mjs';

/** An asked reviewer that hasn’t spoken: its ask is on its way or in hand, or it came to nothing. */
const WAITS = 'waits';
const UNANSWERED = 'unanswered';

/** @param {any} apps @param {any} it */
const authorOf = (apps, it) => apps.store.pending.session(it.sessionId) ?? null;

/**
 * Whose turn a review is as it will be written, and who is asked for it: each reviewer due that wasn’t asked yet. patch
 * goes into the write that moved the turn, so the page draws the review once, and a reviewer that answers at once isn’t
 * asked twice; ask then sends, and returns the agents’ handles. One the chain’s cap stops isn’t in `asked`, so the next
 * change asks again. A review stored before `asked` was counts those due as asked: nobody is rung for an old one.
 * @param {any} apps @param {string} where  the thread it’s in @param {any} it  the review’s item, as the write leaves it
 * @param {any} [turn]  the author’s turn whose call moves it, whose block a review that names no one is (#69)
 * @param {{ after?: any, named?: boolean }} [o]  after: a turn still changing what’s reviewed, whose end the agents’ asks
 *   wait for; named: no turn of its author’s moves it, but a temporary agent’s update made as its author (#2417)
 * @returns {{ patch: Record<string, any>, ask: (itemId?: string) => string[] }}
 */
export function nextTurn(apps, where, it, turn = null, { after, named = false } = {}) {
  const author = authorOf(apps, it);
  const due = dueNow(it);
  const had = it.asked ?? Object.fromEntries(due.map((who) => [who, WAITS]));
  const kept = Object.fromEntries(Object.entries(had).filter(([who]) => due.includes(who)));
  const agents = due.filter((who) => who !== PERSON && !Object.hasOwn(kept, who)).flatMap((who) => reviewerToAsk(apps, where, it, { who, author }));
  const person = due.includes(PERSON) && !Object.hasOwn(kept, PERSON);
  const asked = { ...kept, ...Object.fromEntries(agents.map((se) => [se.personaId, WAITS])), ...(person ? { [PERSON]: WAITS } : {}) };
  const own = person && !it.required ? ownedBy(turn, named) : {};
  return {
    patch: { ...(JSON.stringify(asked) === JSON.stringify(it.asked) ? {} : { asked }), ...own },
    ask(itemId = it.id) {
      const now = apps.store.pending.item(where, itemId);
      if (author && person) askPerson(apps, where, now, author);
      else if (author && !due.includes(PERSON)) apps.bus.emit('review.turn', { se: author, item: now, threadId: where, theirs: false });
      const event = { blockId: it.block.id, revision: it.revision ?? 1, action: 'rereview', from: it.handle };
      // No blockItemId: an ask isn’t the person’s answer, so its turn never marks theirs read (answerDelivered).
      const entry = { threadId: where, source: 'rereview', itemId, from: it.handle, message: { kind: 'event', event } };
      for (const se of agents) {
        const sent = apps.delivery.send({ ...entry, sessionId: se.id }, { after });
        openAsks(apps, se.id).push(sent);
      }
      return agents.map((se) => se.handle);
    },
  };
}

/**
 * What ties the person’s turn on a review that names no reviewers to whoever asked them. Such a review is a block of
 * its author’s turn that asked (#69), whose need counts while that turn is the last. A temporary agent’s update made as
 * its author (#2417) comes in the agent’s own turn, which counts for neither, so it names the person, whom the review
 * asks already: their need is then raised as for a review that names its reviewers (card-needs.mjs, reviewNeed),
 * whatever its author is doing, read again after a restart, and kept until they answer. A revision asks them, and so does
 * a reply in place that gives them their turn back; a request for changes waits on new text first (#2573).
 * @param {any} turn @param {boolean} named
 */
function ownedBy(turn, named) {
  if (turn?.id) return { turnId: turn.id };
  return named ? { required: [{ who: PERSON }] } : {};
}

/**
 * The session of an agent to ask, counted in the wake chain, or none: it’s gone, or the chain is at its cap, which its
 * author is told at its next turn. @param {any} apps @param {string} where @param {any} it @param {{ who: string, author: any }} r
 */
function reviewerToAsk(apps, where, it, { who, author }) {
  const here = apps.sessions.pendingIn(apps.threads.conversationToWrite(where));
  const se = here.find((/** @type {any} */ s) => s.personaId === who && !s.retiredFork);
  if (!se || !author) return [];
  if (!countWake(apps, where)) return [se];
  apps.sessions.tell(author.id, `${se.handle} wasn’t asked to review ${it.block.id}: ${REVIEW_STOPPED}`);
  return [];
}

/**
 * The person’s turn. A review that names its reviewers needs them until they answer, whatever turn runs (card-needs.mjs,
 * reviewNeed). One that names none is a block of the turn that asked, as any that asks (#69).
 * @param {any} apps @param {string} where @param {any} it @param {any} author
 */
function askPerson(apps, where, it, author) {
  if (it.required) apps.bus.emit('review.turn', { se: author, item: it, threadId: where, theirs: true });
  else if (it.turnId) apps.bus.emit('block.asking', { se: author, item: it, threadId: where });
}

/**
 * Whether an ask is on its way or in hand: waiting, taken, or given to a host turn that the one running now goes on from,
 * which settled it as it was interrupted. @param {any} rt @param {string} sessionId @param {string} entryId
 */
function inHand(rt, sessionId, entryId) {
  const e = rt.store.pending.inboxEntry(sessionId, entryId);
  if (e?.state === 'waiting' || e?.state === 'taken') return true;
  const turn = rt.running.turnOf(sessionId);
  return Boolean(turn?.origin?.took) && !turn.closed && turn.origin.took === e?.takenBy;
}

/** Each agent’s asks that may still be open, by its inbox’s Delivery and its session. @type {WeakMap<any, Map<string, any[]>>} */
const OPEN = new WeakMap();

/**
 * The asks sent to an agent that may still be open: kept as they’re sent, and read from its inbox once after a start, so
 * no turn’s end reads every ask it was ever sent. @param {any} rt @param {string} sessionId @returns {any[]}
 */
function openAsks(rt, sessionId) {
  const by = OPEN.get(rt.delivery) ?? new Map();
  OPEN.set(rt.delivery, by);
  if (!by.has(sessionId))
    by.set(
      sessionId,
      rt.delivery.inbox(sessionId).filter((/** @type {any} */ e) => e.source === 'rereview'),
    );
  return by.get(sessionId);
}

/**
 * Who stays asked as a review’s app changes again (app-review.mjs): an agent whose ask waits to start, since its turn
 * reads the review as it is then, and which now waits for this turn’s end; and the person, whom the review still needs
 * from when it rang them. One that names no one is asked as the turn’s own block, which rings as the turn ends (#69).
 * @param {any} apps @param {any} it  the review’s item @param {any} turn  the turn that changes the app, or null
 * @returns {Record<string, string>}
 */
export function askedStill(apps, it, turn) {
  const here = apps.sessions.pendingIn(apps.store.pending.session(it.sessionId)?.threadId);
  const waits = (/** @type {string} */ who) => {
    if (who === PERSON) return Boolean(it.required);
    const se = here.find((/** @type {any} */ s) => s.personaId === who && !s.retiredFork);
    const asks = se ? openAsks(apps, se.id).filter((e) => e.itemId === it.id && apps.store.pending.inboxEntry(se.id, e.id)?.state === 'waiting') : [];
    if (turn) for (const e of asks) apps.delivery.after.hold(e, turn);
    return asks.length > 0;
  };
  return Object.fromEntries(
    Object.keys(it.asked ?? {})
      .filter(waits)
      .map((who) => [who, WAITS]),
  );
}

/** Those of them whose review still waits on the agent’s word. A closed one asks anew if it’s opened again. @param {any} rt @param {any[]} asks @param {any} se */
const stillOpen = (rt, asks, se) =>
  asks.filter((e) => {
    const it = rt.store.pending.item(e.threadId, e.itemId);
    return it && !it.closed && it.asked?.[se.personaId] === WAITS;
  });

/**
 * Finds an agent’s asks that came to nothing: it still owes its word, with no ask waiting or in hand, and no retry or
 * resume of its own to come. Each is marked, and its author told once. It reads the agent’s open asks alone (openAsks),
 * so it costs the same however long the room.
 * @param {any} rt @param {string} sessionId
 * @param {{ stopped?: boolean, told?: { itemId: string, revision?: number }[] }} [o]  stopped: the person ended it, and their Stop leaves the room
 *   stopped, so its author reads so at its next turn; told: the reviews whose author heard it already, of one revision or of any
 */
export function checkAsks(rt, sessionId, { stopped = false, told = [] } = {}) {
  const se = rt.store.pending.session(sessionId);
  if (!se || se.autoRetry || se.wakeRetry || rt.remote.comesBack(sessionId)) return;
  const asks = stillOpen(rt, openAsks(rt, sessionId), se);
  OPEN.get(rt.delivery)?.set(sessionId, asks);
  const live = new Set(asks.filter((e) => inHand(rt, sessionId, e.id)).map((e) => e.itemId));
  for (const [itemId, where] of new Map(asks.map((e) => [e.itemId, e.threadId]))) {
    const it = live.has(itemId) ? null : rt.store.pending.item(where, itemId);
    if (!it || !isRequired(it, se.personaId) || !owes(it, se.personaId)) continue;
    rt.threads.patchItem(where, itemId, { asked: { ...it.asked, [se.personaId]: UNANSWERED } });
    const heard = told.some((t) => t.itemId === itemId && (t.revision === undefined || t.revision === (it.revision ?? 1)));
    if (!heard) tellNoReview(rt, where, it, { se, stopped });
  }
}

/** @param {any} rt @param {string} where @param {any} it @param {{ se: any, stopped: boolean }} r  se: the reviewer’s session */
function tellNoReview(rt, where, it, { se, stopped }) {
  if (!stopped) return void tellAuthor(rt, where, it, { from: se.handle, action: 'no_review' });
  const author = authorOf(rt, it);
  if (author) rt.sessions.tell(author.id, `${se.handle} was stopped before it reviewed ${it.block.id}. To ask again, @-mention it.`);
}

/**
 * Wakes a review’s author with what became of it that no verdict says: a reviewer that didn’t answer, or the last one it
 * waited on left, which leaves it accepted or waiting on its author to name another (#2545). At the chain’s cap it reads so at its next turn.
 * @param {any} rt @param {string} where @param {any} it @param {{ from: string, action: 'no_review' | 'left' }} r
 */
export function tellAuthor(rt, where, it, { from, action }) {
  const author = authorOf(rt, it);
  if (!author) return;
  const event = { blockId: it.block.id, revision: it.revision ?? 1, action, from, ...(action === 'left' ? { accepted: reviewState(it) === 'accepted' } : {}) };
  if (countWake(rt, where)) return void rt.sessions.tell(author.id, `${noReviewSays(event)} ${REVIEW_STOPPED}`);
  rt.delivery.send({ sessionId: author.id, threadId: where, source: 'review', itemId: it.id, from, message: { kind: 'event', event } });
}

/** The first words of an event with no verdict in it. @param {{ from: string, blockId: string, revision: number, action: string }} event */
export const noReviewSays = ({ from, blockId, revision, action }) =>
  action === 'left'
    ? `${from}, which “${blockId}” (revision ${revision}) required, left the conversation.`
    : `${from} didn’t review “${blockId}” (revision ${revision}) when asked.`;

/**
 * Whether what a review’s author is to hear of it is no longer true, so it wakes no one: the reviewer was asked again or
 * spoke since, or the review was revised or closed.
 * @param {any} it  the review now, or undefined @param {{ action: string, from: string, revision: number }} event
 */
export function staleNotice(it, { action, from, revision }) {
  if (!it || it.closed || (it.revision ?? 1) !== revision) return true;
  if (action === 'left') return reviewState(it) !== 'accepted' && !it.required?.some((/** @type {any} */ r) => r.gone && r.handle === from);
  const who = it.required?.find((/** @type {any} */ r) => r.handle === from)?.who;
  return it.asked?.[who] !== UNANSWERED;
}
