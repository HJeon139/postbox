// What a temporary agent still waits for when its turn ends (#1614; designs/architecture/child-sessions.md, “When its task
// is done”). Its task isn’t done while something for it is still to come: a teammate’s answer, the person’s, a wake it
// set or its quota’s reset. It’s read from what is stored each time, so a restart changes nothing.

import { stoppedBy } from './entry-starts.mjs';
import { clip } from './helpers.mjs';

/** @typedef {{ what: string, tell: boolean }} Waits  in words for its parent, and whether its parent should hear */

/** What comes to an agent that keeps no task open: what others said to it, unasked. */
const UNASKED = new Set(['mention', 'person', 'notice']);

/** Why a teammate can’t go on with what it was asked until something changes, or ''. @param {any} to */
const stuck = (to) => stoppedBy(to) || (to.remoteTurn?.state === 'lost' ? 'its host is out of reach' : '');

/**
 * The teammate whose answer is still to come: it hasn’t ended the turn that takes the question, or that turn failed and
 * will be tried again, or it has answered and the child hasn’t read it. One that ended that turn with no answer owes none.
 * Its parent isn’t one: what it says to its parent is its result, which its end brings. Nor is one its reply went back to.
 * @param {any} rt @param {any} se @param {any} child @returns {Waits | null}
 */
function answering(rt, se, child) {
  const asks = (/** @type {any} */ e) => e.source === 'mention' && e.from === se.handle && !e.bounce;
  /** @type {Waits | null} */
  let found = null;
  for (const to of rt.sessions.pendingIn(rt.threads.conversationToWrite(se.threadId))) {
    if (to.id === child.by || to.id === se.id) continue;
    const inbox = rt.delivery.inbox(to.id);
    const mine = inbox.filter(asks);
    if (!mine.length) continue;
    const why = stuck(to);
    const last = inbox.findLast((/** @type {any} */ e) => e.takenBy)?.takenBy;
    const tries = why || to.autoRetry || to.wakeRetry;
    const open = (/** @type {any} */ e) => e.state === 'waiting' || e.state === 'taken' || (tries && e.takenBy && e.takenBy === last);
    const answered = rt.delivery.waiting(se.id).some((/** @type {any} */ e) => e.source === 'mention' && e.from === to.handle);
    if (!answered && !mine.some(open)) continue;
    // One that can’t go on is the one to name.
    if (why) return { what: `an answer from ${to.handle}, which can’t give one now: ${why}`, tell: true };
    found ??= { what: `an answer from ${to.handle}`, tell: false };
  }
  return found;
}

/**
 * What a child that isn’t at work waits for, or null: its task is done.
 * @param {any} rt @param {any} se  as written @param {any} child  its record
 * @returns {Waits | null}
 */
export function waitsFor(rt, se, child) {
  if (se.quota?.until > Date.now()) return { what: `its quota, ${stoppedBy(se)}`, tell: true };
  if (se.needs && se.needs.kind !== 'failed') return { what: `the person: ${clip(String(se.needs.text ?? 'an answer'), 160)}`, tell: true };
  if (se.autoRetry || se.wakeRetry) return { what: 'its provider, to try again', tell: false };
  const wakes = Object.values(rt.store.pending.schedules());
  if (wakes.some((/** @type {any} */ sc) => sc.sessionId === se.id)) return { what: 'a wake it set', tell: true };
  if (rt.delivery.waiting(se.id).some((/** @type {any} */ e) => !UNASKED.has(e.source))) return { what: 'its next turn', tell: false };
  return answering(rt, se, child);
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
