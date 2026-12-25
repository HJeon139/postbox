// What a temporary agent still waits for when its turn ends (#1614; designs/architecture/child-sessions.md, “When its task
// is done”). Its task isn’t done while something for it is still to come: a teammate’s answer, the person’s, a wake it
// set or its quota’s reset. It’s read from what is stored each time, so a restart changes nothing.

import { children } from './child-grants.mjs';
import { stoppedBy } from './entry-starts.mjs';
import { clip } from './helpers.mjs';
import { processJobs } from './live-stop.mjs';
import { cutOffOf } from './quota-cut.mjs';
import { didNoWork } from './reply-back.mjs';
import { byArrival } from './turn-batch.mjs';

/** @typedef {{ what: string, tell: boolean }} Waits  in words for its parent, and whether its parent should hear */

/** What comes to an agent that keeps no task open: what others said to it, unasked. */
const UNASKED = new Set(['mention', 'person', 'notice']);

/** Why a teammate can’t go on with what it was asked until something changes, or ''. @param {any} to */
const stuck = (to) => stoppedBy(to) || (to.remoteTurn?.state === 'lost' ? 'its host is out of reach' : '');

/** How many entries may come in a row with an earlier time than the one before: a message waits for its files. */
const LATE = 20;

/**
 * What came to an agent since `at`, newest first: an inbox is in that order, so this costs what came since, however long
 * the room. @param {any[]} inbox @param {number} at
 */
function* since(inbox, at) {
  for (let i = inbox.length - 1, late = 0; i >= 0 && late < LATE; i--) {
    const e = inbox[i];
    if (e.at < at) late++;
    else {
      late = 0;
      yield e;
    }
  }
}

/**
 * A child’s turn ended: one that a teammate’s message or the person’s woke, and that only wrote, is kept as that. What it
 * says to a teammate then is most often “thanks, nothing more”, and what it says last isn’t its result. In a run with real
 * agents, each thanks counted as a question, so a child whose task was done stayed, and three agents answered each
 * other’s thanks for 39 turns (#1614). @param {any} rt @param {any} turn @param {any} persona
 */
export function noteWrote(rt, turn, persona) {
  const entries = turn.asked?.message?.entries ?? [];
  // A task, an answer of the person’s or a wake has a turn of its own, with no entries listed: what it says counts.
  if (!entries.length || !didNoWork(turn) || entries.some((/** @type {any} */ e) => !UNASKED.has(e.source))) return;
  rt.personas.markChild(persona.id, { wrote: [...(persona.child.wrote ?? []), turn.id] });
}

/**
 * The questions a child asked an agent, newest first: its @-mentions from turns that did work, and its first one, whatever
 * its turn did. Not a reply that went back on its own. @param {any} rt @param {any} to @param {any} se  the child @param {any} persona
 */
function questions(rt, to, se, persona) {
  const inbox = rt.delivery.inbox(to.id);
  const wrote = new Set(persona.child.wrote ?? []);
  const from = (/** @type {any} */ e) => {
    const it = rt.store.pending.item(e.threadId, e.itemId);
    return it?.turnId ?? it?.fromTurnId;
  };
  /** @type {string | undefined} the turn that took something of its last */
  let last;
  const all = [];
  for (const e of since(inbox, persona.createdAt)) {
    last ??= e.takenBy;
    if (e.source === 'mention' && e.from === se.handle && !e.bounce) all.push(e);
  }
  return { last, asks: all.filter((e, i) => i === all.length - 1 || !wrote.has(from(e))) };
}

/**
 * The teammate whose answer is still to come: it hasn’t ended the turn that takes the question, or that turn, its last,
 * failed and will be tried again, or it has answered and the child hasn’t read it. One that ended that turn with no answer
 * owes none. Its parent isn’t one: what it says to its parent is its result, which its end brings.
 * @param {any} rt @param {any} se @param {any} persona @returns {Waits | null}
 */
function answering(rt, se, persona) {
  /** @type {Waits | null} */
  let found = null;
  const own = rt.delivery.inbox(se.id).filter((/** @type {any} */ e) => e.source === 'mention');
  for (const to of rt.sessions.pendingIn(rt.threads.conversationToWrite(se.threadId))) {
    if (to.id === persona.child.by || to.id === se.id) continue;
    const { last, asks } = questions(rt, to, se, persona);
    if (!asks.length) continue;
    const why = stuck(to);
    const again = Boolean(why || to.autoRetry || to.wakeRetry);
    const open = asks.some((e) => e.state === 'waiting' || e.state === 'taken' || (again && e.takenBy && e.takenBy === last));
    const came = own.filter((/** @type {any} */ e) => e.from === to.handle && e.at >= asks[0].at);
    const unread = came.length > 0 && came.every((/** @type {any} */ e) => e.state === 'waiting');
    if (!open && !unread) continue;
    // One that can’t go on is the one to name.
    if (why) return { what: `an answer from ${to.handle}, which can’t give one now: ${why}`, tell: true };
    found ??= { what: `an answer from ${to.handle}`, tell: false };
  }
  return found;
}

/**
 * What a child that isn’t at work waits for, or null: its task is done.
 * @param {any} rt @param {any} se  as written @param {any} persona  its record
 * @returns {Waits | null}
 */
export function waitsFor(rt, se, persona) {
  if (se.quota?.until > Date.now()) return { what: `its quota, ${stoppedBy(se)}`, tell: true };
  // Its quota is back, and what it cut off goes again now (quota-again.mjs, goAgain), at the reset or as a turn on that
  // quota ends well, which clears the mark first (turn-quota.mjs, quotaBack). With no reset known, nothing says when: it failed.
  if ((!se.quota || se.quota.until) && cutOffOf(rt, se).length) return { what: 'its next turn', tell: false };
  // Failed, with no try of its own to come, or out of a quota that named no reset (below). A failure it worked past but
  // still owes is its need too, in state `needs` (worked-past.mjs, #2646): read as failed, as settleChild reads it.
  const failed = se.needs?.kind === 'failed' || (se.state === 'failed' && se.quota && !se.quota.until);
  // A reply that named the person holds no failed child, as below, though a quota keeps it as its need (turn-finish.mjs, markFailed).
  const asks = se.needs && se.needs.kind !== 'failed' && !(failed && se.needs.kind === 'mention');
  if (asks) return { what: `the person: ${clip(String(se.needs.text ?? 'an answer'), 160)}`, tell: true };
  if (se.remoteTurn?.resume) return { what: 'its host, to go on with its turn there', tell: true };
  if (se.autoRetry || se.wakeRetry) return { what: 'its provider, to try again', tell: false };
  const wakes = Object.values(rt.store.pending.schedules());
  if (wakes.some((/** @type {any} */ sc) => sc.sessionId === se.id)) return { what: 'a wake it set', tell: true };
  // Failed, with no try of its own to come, or out of a quota that named no reset: its next turn would wait for the
  // person, whatever asked for it, so its task ends here, and its parent hears why. Not while a card of its own waits for
  // the person, such as a draft it asked them to review: it closes once they answer (#2548).
  if (failed) {
    // A reply that named the person isn’t one: it asks for no answer it waits on, and ranks last, so it hides no card (RANK).
    const card = rt.turnService.asks.lastingNeed(se);
    return card && card.kind !== 'mention' ? { what: `the person: ${clip(String(card.text ?? 'an answer'), 160)}`, tell: true } : null;
  }
  if (rt.delivery.waiting(se.id).some((/** @type {any} */ e) => !UNASKED.has(e.source))) return { what: 'its next turn', tell: false };
  return answering(rt, se, persona);
}

/** What keeps a child at work past its turn: a child of its own, or what a turn left running. @param {any} rt @param {any} se */
function workLeft(rt, se) {
  if (children(rt).some((c) => c.persona.child.by === se.id)) return true;
  // What its turn on a host left running, whose end wakes it (remote/turns-jobs.mjs).
  if (se.jobs?.some((/** @type {any} */ j) => j.host && !j.stopping)) return true;
  const held = rt.running.executionOf(se.id)?.control.holding?.();
  return Boolean(held && (held.subagents || held.looping || held.owed || processJobs(rt, se.id).length));
}

/** What a child with work going waits for. Its parent isn’t told: that work’s end settles it. */
const AT_WORK = Object.freeze({ what: 'its own work', tell: false });

/**
 * What holds a child whose turn is over, or ending, from closing: work it still has going, or what is to come for its
 * task; null when it closes now. Its close and a failed turn’s alert read this one check, so the person is spared the
 * alert only for a child that does close: one whose own temporary agent was still at work stayed, and no one was told (#2548).
 * @param {any} rt @param {any} se @param {any} persona @returns {Waits | null}
 */
export function holdsChild(rt, se, persona) {
  return workLeft(rt, se) ? AT_WORK : waitsFor(rt, se, persona);
}

/**
 * Whether an agent whose turn just failed is a child that closes for it, with its parent there to hear why: the person
 * isn’t alerted to a failure its parent acts on (#2548). Not one whose turn on a host lost its link, which stays until it’s
 * attached again (remote/turns-end.mjs). @param {any} rt @param {string} sessionId
 */
export function failsToParent(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  const persona = se && rt.store.pending.persona(se.personaId);
  if (!persona?.child || rt.running.awaitsAttach(sessionId)) return false;
  return Boolean(rt.store.pending.session(persona.child.by) && !holdsChild(rt, se, persona));
}

/**
 * The failed reply of its last turn that the person dismissed, or undefined, in any thread of its conversation: a review
 * in a topic thread that requires it runs its turn there. The dismiss ends a retry’s wait and leaves the child idle, not
 * failed, yet its task wasn’t done, so its parent hears that it failed, not that it finished (#2555). One nobody dismissed
 * isn’t that: a turn its CLI started itself, as for a job’s end, holds no agent as failed when it fails (#2188). Nor is a
 * failed line of a turn that ended well, such as a view_app download card or a confirmed push.
 * @param {any} rt @param {any} se @returns {any}
 */
export function lastTurnDismissed(rt, se) {
  if (!se.lastTurnId) return undefined;
  const mine = (/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id && i.status === 'failed' && i.dismissed;
  for (const id of rt.threads.conversationThreads(se.threadId)) {
    const found = rt.store.pending.turnItems(id, se.lastTurnId).findLast(mine);
    if (found) return found;
  }
  return undefined;
}

/**
 * An entry of its inbox that failed, as the second loss of the turn that had it does (#466), with nothing delivered to it
 * since: the restart that failed it leaves the child idle, yet its task wasn’t done (#2644). Ordered by arrival time,
 * since `seq` counts from 0 again after each restart. @param {any} rt @param {any} se
 */
export function lostTask(rt, se) {
  const inbox = rt.delivery.inbox(se.id);
  const lost = inbox.findLast((/** @type {any} */ e) => e.state === 'failed');
  return lost && !inbox.some((/** @type {any} */ e) => e.state === 'delivered' && byArrival(e, lost) > 0) ? lost : undefined;
}

/** Why a child whose task was lost twice failed, for its parent. */
const LOST = 'Postbox stopped or lost its connection twice while it worked, so its task couldn’t be sent to it again';

/**
 * Why its last turn failed, in its harness’s words, so its parent can act on it: a model it can’t run, or a sign-in. The
 * failed reply its need names, wherever it is, such as its parent’s thread for a review it took there, or, out of a quota
 * that raised no such need, the last reply it cut off (quota-again.mjs, keepCut); else that its task was lost twice, or
 * the last failed reply in its own thread.
 * @param {any} rt @param {any} se @param {any} child @returns {string}
 */
export function whyFailed(rt, se, child) {
  const { needs } = se;
  const at = needs?.kind === 'failed' ? { threadId: needs.threadId ?? se.threadId, itemId: needs.itemId } : cutOffOf(rt, se).at(-1);
  const named = (at ? rt.store.pending.item(at.threadId, at.itemId) : null) ?? lastTurnDismissed(rt, se);
  // One the person dismissed wasn’t tried again, which its parent should know before it tries again itself (#2555).
  if (named?.error) return named.dismissed ? `${named.error} The person dismissed that reply, so it wasn’t tried again.` : named.error;
  if (lostTask(rt, se)) return LOST;
  const ownLast = (/** @type {any} */ i) => i.kind === 'agent' && i.sessionId === se.id && i.status === 'failed';
  return rt.store.pending.items(child.topicId).findLast(ownLast)?.error ?? '';
}

/**
 * Its parent hears once what it waits for, in its own next turn. It isn’t woken: there’s nothing for it to do but end the
 * child, and the person sees “needs you”. @param {any} rt @param {any} se @param {any} persona @param {Waits} waits
 */
export function tellWaits(rt, se, persona, { what, tell }) {
  const { child } = persona;
  if (!tell || child.toldWaits === what) return;
  rt.personas.markChild(persona.id, { toldWaits: what });
  const text = `${se.handle}, whom you gave a task, waits for ${what}. It goes on by itself then, so there’s nothing to do, unless you want to end it with stop_agent.`;
  rt.delivery.send({ sessionId: child.by, threadId: child.replyTo, source: 'notice', text });
}

/** What a child is told when a permission taken away stopped what it ran (narrow-save.mjs): its task goes on without it. */
const NARROWED =
  'The person changed what you may do, and that stopped what you were running. Go on with your task within it, or say in your result what you couldn’t do.';

/** A child’s process stopped for a permission taken away, not its task. @param {any} rt @param {string} sessionId */
export function goOnNarrowed(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  const child = se && rt.store.pending.persona(se.personaId)?.child;
  if (child) rt.delivery.send({ sessionId, threadId: child.topicId, source: 'check', text: NARROWED, message: { kind: 'notice', text: NARROWED } });
}
