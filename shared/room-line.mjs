// What a room’s work waits on, in one still line for its header and its rail row (#1746; designs/508/1746-waiting-states.md,
// “One line for the room”). Every agent idle reads the same whether the room is done or stalled; this line tells them
// apart from the room’s records alone, never from what an agent said in chat. It never alarms: it adds nothing to
// “needs you”, the tab title or notifications, which stay the one alarm (designs/developing.md, “Design habits”).

import { agentState } from './agent-state.mjs';

/** How long nothing has run before a room with open progress steps reads “Stalled”: the issue’s definition of idle. */
export const STALL_MS = 10 * 60_000;

/** The progress-step states that are still open: an agent left them unfinished. */
const OPEN_STEPS = new Set(['pending', 'running', 'stalled']);

/**
 * @typedef {{ kind: 'needs' | 'working' | 'waiting' | 'stalled' | 'quiet', text: string }} RoomLine
 * @typedef {{ id: string, sessionId: string, title: string, open: number }} OpenProgress
 */

/** A progress block’s open steps, or 0 for any other item. @param {any} it */
export function openSteps(it) {
  if (it?.kind !== 'block' || !it.valid || it.block?.type !== 'progress' || !Array.isArray(it.block.steps)) return 0;
  return it.block.steps.filter((/** @type {any} */ s) => OPEN_STEPS.has(s.state)).length;
}

/**
 * Why each idle agent of the room waits, by the table in the design: its background work, its quota, a provider retry,
 * a scheduled wake, a paused run clock. @param {any} room @param {(at: number) => string} timeOf
 */
function waits(room, timeOf) {
  const out = [];
  for (const se of room.sessions) {
    const st = agentState(se, room.now);
    if (st.state === 'job') out.push(`${se.handle}’s background work`);
    else if (st.state === 'quota') out.push(st.until ? `${se.handle} out of quota until ${timeOf(st.until)}` : `${se.handle} out of quota`);
    else if (st.state === 'retrying') out.push(`${se.handle} retries at ${timeOf(st.until ?? room.now)}`);
    const wake = wakeOf(room.schedules, se.id);
    if (wake) out.push(`${se.handle} wakes at ${timeOf(wake.at)}`);
    if (room.clocks?.[se.id]?.state === 'paused') out.push(`${se.handle}’s run clock is paused`);
  }
  return out;
}

/**
 * An agent’s next scheduled wake still to come, or null. A follow (server/pr-follow.mjs) isn’t one: it may never wake
 * its agent, so a room with open work still reads as stalled. @param {Record<string, any> | undefined} schedules
 * @param {string} sessionId @returns {any}
 */
export function wakeOf(schedules, sessionId) {
  /** @type {any} */
  let next = null;
  for (const sc of Object.values(schedules ?? {})) {
    if (sc.sessionId !== sessionId || sc.running || sc.checks?.follow || sc.status === 'canceled') continue;
    if (!next || sc.at < next.at) next = sc;
  }
  return next;
}

/**
 * The room’s line: needs-you wins, then a running turn, then anything waiting, then open progress steps once nothing has
 * run for STALL_MS, else “Quiet”. Open work is measured, not guessed: a room with no open progress step is quiet.
 * @param {{ sessions: any[], schedules?: Record<string, any>, clocks?: Record<string, any>, progress?: OpenProgress[],
 *   lastAt?: number | null, now: number }} room  its agents’ sessions, the store’s schedules and run clocks, its open
 *   progress blocks (the thread header’s), and when anything last happened in it
 * @param {(at: number) => string} [timeOf]  how a time reads
 * @returns {RoomLine}
 */
export function roomLine(room, timeOf = (at) => new Date(at).toLocaleTimeString()) {
  const states = room.sessions.map((se) => agentState(se, room.now).state);
  if (states.some((s) => s === 'you' || s === 'failed')) return { kind: 'needs', text: '' };
  const working = states.filter((s) => s === 'running' || s === 'stopping').length;
  if (working) return { kind: 'working', text: `Working: ${working} ${working === 1 ? 'agent' : 'agents'}` };
  const why = waits(room, timeOf);
  if (why.length) return { kind: 'waiting', text: `Waiting: ${why.join(' · ')}` };
  const open = room.progress ?? [];
  const steps = open.reduce((a, p) => a + p.open, 0);
  const last = Math.max(room.lastAt ?? 0, ...room.sessions.map((se) => se.finishedAt ?? 0));
  const quiet = room.now - last;
  if (!steps || quiet < STALL_MS) return { kind: 'quiet', text: 'Quiet' };
  const where = open.length === 1 ? `in ‘${open[0].title}’` : `in ${open.length} progress blocks`;
  const minutes = Math.floor(quiet / 60_000);
  return {
    kind: 'stalled',
    text: `Stalled for ${minutes} min: nothing is running or scheduled, and ${steps} ${steps === 1 ? 'step is' : 'steps are'} open ${where}`,
  };
}
