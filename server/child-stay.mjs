// A temporary agent that stays after its result (#2594; designs/architecture/child-sessions.md, “A child that stays”):
// started with `stay`, it gives its starter its result as any child does, then stays in the room, idle, with its session
// and worktree, for whoever @-mentions it. It leaves when its starter ends it with stop_agent, the person ends or removes
// it while it’s idle, it has had no turn for a day, or its starter leaves. A stop of its starter leaves it in the room.

import { refusedLast } from './child-refused.mjs';
import { whenWritable } from './store-wait.mjs';

/** How long a staying child may go without a turn before it leaves (the owner, 23 December 2026). */
export const IDLE_MS = 24 * 60 * 60 * 1000;

/**
 * What the brief tells any child of how its task ends, and what a staying one is told on top. @param {string} by  its
 * starter’s handle @param {boolean} stay @param {boolean} [withStarter]  its starter is a temporary agent, which it leaves with
 */
export const endText = (by, stay, withStarter = false) =>
  ` Your task is done${stay ? '' : ', and you leave,'} when your turn ends with no answer still to come, so a question to ${by} goes in your result: do what you can without it first. What you say last is your result, and reaches ${by} by itself. Don’t address ${by} or begin with its name: an @ before it wakes ${by} at once, and again for your result.${
    stay
      ? ` After your result you stay in the room, with what you know: anyone may @-mention you for more, and your reply goes to whoever asked, as any agent’s does. You leave when ${by} ends you${withStarter ? ` or leaves` : ''}, or after a day with no turn.`
      : ''
  }`;

/** What start_agent’s answer says of when it leaves. @param {boolean} stay @param {boolean} [withStarter]  its starter is a temporary agent */
export const leavesText = (stay, withStarter = false) =>
  stay
    ? `It stays in the room after its result, for @-mentions, until you end it with stop_agent${withStarter ? ' or leave' : ''}, or after a day with no turn. ${KEEP}`
    : 'It leaves the room once it’s done.';

/**
 * How its starter decides whether to keep one that stays, and how it switches what one runs with, which no tool of its
 * starter’s changes once it’s started (the owner, 25 December 2026: it can keep, “but it can also choose to switch if
 * needed”).
 */
const KEEP =
  'Keep it only while you have a planned further use for it: with none, end it with stop_agent. If a later task needs another harness, model or effort than it runs with, end it with stop_agent and start one that fits.';

/**
 * A stop of its starter stops work, and makes no agent leave the list (the owner, 25 December 2026: “removing them on a
 * stop is confusing”): each one that stays after its result has its own turn stopped, if it has one, and stays. Its
 * starter’s next turn names them, once, so it ends the ones it has no planned use for. Returns the rest, which end with
 * the stop. @param {any} rt @param {string} starterId @param {{ se: any, persona: any }[]} own @param {string} by
 */
export function keepOnStop(rt, starterId, own, by) {
  const kept = own.filter((c) => c.persona.child.resulted && !rt.delivery.leaving.has(c.se.id));
  for (const { se } of kept) if (rt.running.busy(se.id)) rt.stop(se.id, { by, silent: true });
  if (kept.length)
    askToClean(
      rt,
      starterId,
      kept.map((c) => c.se.handle),
    );
  return own.filter((c) => !kept.includes(c));
}

/**
 * Whether a child holds its temporary starter. One that stays after its result doesn’t, as it leaves with it (the owner,
 * 25 December 2026), but only once the answer it’s on is over: a turn it’s at, or one a message waiting starts. A notice
 * starts none, so it holds nothing. @param {any} rt @param {{ se: any, persona: any }} c
 */
export function holdsStarter(rt, c) {
  return !c.persona.child.resulted || rt.running.busy(c.se.id) || rt.delivery.wantsTurn(c.se.id);
}

/** What a stopped starter reads at its next turn of the ones that stay. @param {string[]} names */
export const cleanText = (names) =>
  `You were stopped, and ${names.join(', ')} ${names.length > 1 ? 'stay' : 'stays'} in the room, idle after ${names.length > 1 ? 'their results' : 'its result'}. Keep each only while you have a planned further use for it, and end the rest with stop_agent.`;

/** Tells a starter its staying agents stayed, once until its next turn reads it. @param {any} rt @param {string} starterId @param {string[]} names */
function askToClean(rt, starterId, names) {
  const se = rt.store.pending.session(starterId);
  if (!se || rt.delivery.leaving.has(starterId) || se.context?.some((/** @type {string} */ c) => c.includes('You were stopped, and '))) return;
  rt.sessions.tell(starterId, cleanText(names));
}

/** The idle ends waiting, by session. @type {Map<string, NodeJS.Timeout>} */
const timers = new Map();

/**
 * Whether a child stays rather than close now that its task is over: a staying one gives its first result and stays, and
 * after that nothing settling closes it. A first turn that failed closes it as any. @param {any} rt @param {any} se
 * @param {any} persona @param {boolean} failed @param {(s: any) => { said: string }} lastWords @returns {boolean}
 */
export function stays(rt, se, persona, failed, lastWords) {
  const { child } = persona;
  if (!child.stay || (failed && !child.resulted)) return false;
  if (!child.resulted) firstResult(rt, se, persona, lastWords(se).said);
  armIdle(rt, se.id);
  return true;
}

/** Its result, which wakes its starter, and its line says it stays. @param {any} rt @param {any} se @param {any} persona @param {string} said */
function firstResult(rt, se, persona, said) {
  const { child } = persona;
  const now = Date.now();
  rt.personas.markChild(persona.id, { resulted: now, idleSince: now });
  const words = said ? `\n\nWhat it said:\n\n${said}` : `\n\nIt said nothing.${refusedLast(rt, se, child)}`;
  const folder = child.place ? folderText(child.place, child.back) : '';
  const withStarter = Boolean(rt.store.pending.persona(rt.store.pending.session(child.by)?.personaId)?.child);
  const text = `${se.handle} finished the task you gave it, and stays in the room: @-mention it for more. ${KEEP} It leaves by itself ${withStarter ? 'when you leave, or ' : ''}after a day with no turn.${words}${folder}`;
  rt.delivery.send({ sessionId: child.by, threadId: child.replyTo, source: 'result', text, from: se.handle, retryId: `child:${se.id}:result` });
  const conv = rt.threads.conversationToWrite(se.threadId);
  if (child.lineId) rt.threads.patchItem(rt.store.pending.item(conv, child.lineId) ? conv : child.topicId, child.lineId, { state: 'stays' });
}

/**
 * Where its work goes on, and how it comes to its starter. On another computer (child-move.mjs), its folder is there, and
 * its starter can’t read it. @param {any} place @param {unknown} back
 */
const folderText = (place, back) =>
  `\n\nIt works on in its own folder, ${place.folder}${back ? ', on the computer it works on' : ''}. What it changes there comes to you on the branch ${place.branch} when it leaves, with the command that applies it.${back ? '' : ' Until then you can read it there.'}`;

/**
 * A staying child’s own turn ended, however it ended: it’s idle from now. A turn that failed or was stopped restarts the
 * day too, or one that ran past the day’s end would leave right after it. @param {any} rt @param {string} sessionId
 */
export function idleFrom(rt, sessionId) {
  const persona = rt.store.pending.persona(rt.store.pending.session(sessionId)?.personaId);
  if (!persona?.child?.resulted || rt.delivery.leaving.has(sessionId)) return;
  rt.personas.markChild(persona.id, { idleSince: Date.now() });
  armIdle(rt, sessionId);
}

/** What a staying child that has had no turn for a day sends, for child-close.mjs to close it. */
export const IDLE_OVER = 'child.idle';

/** Sets its idle end, from when it went idle; a restart sets it again from what’s stored. @param {any} rt @param {string} sessionId */
export function armIdle(rt, sessionId) {
  clearTimeout(timers.get(sessionId));
  const persona = rt.store.pending.persona(rt.store.pending.session(sessionId)?.personaId);
  const since = persona?.child?.idleSince;
  if (!since) return;
  const timer = setTimeout(() => endIdle(rt, sessionId), Math.max(0, since + IDLE_MS - Date.now()));
  timer.unref();
  timers.set(sessionId, timer);
}

/** It’s no longer a temporary agent, made a room agent (agent-nesting.mjs): no idle end. @param {string} sessionId */
export function disarmIdle(sessionId) {
  clearTimeout(timers.get(sessionId));
  timers.delete(sessionId);
}

/** Whether an idle end is set for a session. @param {string} sessionId */
export const idleArmed = (sessionId) => timers.has(sessionId);

/** A day with no turn is over, if nothing woke it meanwhile. @param {any} rt @param {string} sessionId */
function endIdle(rt, sessionId) {
  timers.delete(sessionId);
  if (!rt.store.writable) return void whenWritable(rt, () => endIdle(rt, sessionId)); // its close writes
  const se = rt.store.pending.session(sessionId);
  const persona = se && rt.store.pending.persona(se.personaId);
  const since = persona?.child?.idleSince;
  // At work, or with a message that starts a turn, its turn’s end sets the day again (idleFrom); a notice starts none.
  if (!since || rt.closing || rt.running.busy(sessionId) || rt.delivery.wantsTurn(sessionId)) return;
  if (since + IDLE_MS > Date.now()) return void armIdle(rt, sessionId);
  rt.bus.emit(IDLE_OVER, { se, persona });
}

/** A staying child whose own later turn the person stopped stays: only its task’s turns end it. @param {any} persona */
export const staysStopped = (persona) => Boolean(persona?.child?.resulted);
