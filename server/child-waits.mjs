// What a temporary agent still waits for when its turn ends (#1614; designs/architecture/child-sessions.md, “When its task
// is done”). Its task isn’t done while something for it is still to come: a teammate’s answer, the person’s, a wake it
// set or its quota’s reset. It’s read from what is stored each time, so a restart changes nothing.

import { stoppedBy } from './entry-starts.mjs';
import { clip } from './helpers.mjs';
import { didNoWork } from './reply-back.mjs';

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
 * Whether what an agent says to another goes in its result alone: it’s a child, and the other its parent. Its result brings
 * what it said last and wakes its parent once, so a mention would wake it twice, or for news it can’t act on. A reply to
 * what its parent asked goes back to it as any reply does (reply-back.mjs). @param {any} rt @param {any} se  who speaks @param {string} handle
 */
export function inResultOnly(rt, se, handle) {
  const child = rt.store.pending.persona(se.personaId)?.child;
  return Boolean(child) && rt.store.pending.session(child.by)?.handle.toLowerCase() === handle.toLowerCase();
}

/**
 * What a child that isn’t at work waits for, or null: its task is done.
 * @param {any} rt @param {any} se  as written @param {any} persona  its record
 * @returns {Waits | null}
 */
export function waitsFor(rt, se, persona) {
  if (se.quota?.until > Date.now()) return { what: `its quota, ${stoppedBy(se)}`, tell: true };
  if (se.needs && se.needs.kind !== 'failed') return { what: `the person: ${clip(String(se.needs.text ?? 'an answer'), 160)}`, tell: true };
  if (se.autoRetry || se.wakeRetry) return { what: 'its provider, to try again', tell: false };
  const wakes = Object.values(rt.store.pending.schedules());
  if (wakes.some((/** @type {any} */ sc) => sc.sessionId === se.id)) return { what: 'a wake it set', tell: true };
  if (rt.delivery.waiting(se.id).some((/** @type {any} */ e) => !UNASKED.has(e.source))) return { what: 'its next turn', tell: false };
  return answering(rt, se, persona);
}

/** A child out of quota goes on with its task at the reset: this waits in its inbox until then. @param {any} rt @param {any} se @param {any} child */
export function goOnAtReset(rt, se, child) {
  const text = 'Your quota is back. Go on with your task from where you stopped.';
  const retryId = `quota:${se.quota.until}`;
  rt.delivery.send({ sessionId: se.id, threadId: child.topicId, source: 'check', text, message: { kind: 'notice', text }, retryId });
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

/** Whether a child that was just stopped goes on, since only its permission changed. @param {any} rt @param {string} sessionId */
export const goesOn = (rt, sessionId) => rt.delivery.waiting(sessionId).some((/** @type {any} */ e) => e.text === NARROWED);

/** A child’s process stopped for a permission taken away, not its task. @param {any} rt @param {string} sessionId */
export function goOnNarrowed(rt, sessionId) {
  const se = rt.store.pending.session(sessionId);
  const child = se && rt.store.pending.persona(se.personaId)?.child;
  if (child) rt.delivery.send({ sessionId, threadId: child.topicId, source: 'check', text: NARROWED, message: { kind: 'notice', text: NARROWED } });
}
