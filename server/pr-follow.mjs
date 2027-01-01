// A pull request an agent waited on stays watched after the turn that wait woke (#2900), with no second call: agents
// labeled a pull request ready and never asked for the wait that its review ends. Why, in
// designs/architecture/background-processes.md, “A pull request stays watched”.

import { checksName } from './checks-wake.mjs';

/** How long a follow watches, the most one wake may wait. It then ends with no turn. */
const FOLLOW_MS = 7 * 24 * 3600_000;

/** Whether two checks records name one pull request. GitHub reads names in any case. @param {any} a @param {any} b */
const samePr = (a, b) => checksName(a).toLowerCase() === checksName(b).toLowerCase();

/** An agent’s pending waits on one pull request, its follow among them. @param {any} rt @param {string} sessionId @param {any} pr */
const waitsOn = (rt, sessionId, pr) =>
  Object.values(rt.store.pending.schedules()).filter((sc) => sc.sessionId === sessionId && !sc.running && sc.checks && samePr(sc.checks, pr));

/** Whether a wake is a follow: Postbox’s own watch, which the agent didn’t ask for. @param {any} sc */
export const isFollow = (sc) => Boolean(sc?.checks?.follow);

/**
 * The follow to schedule once a checks wake’s turn has ended, as scheduleWake’s options, or null: for a wake that
 * waited on no pull request, for an agent that already waits on it, and for a temporary agent, which would stay for it.
 * @param {any} rt @param {any} sc  the wake, whose follows its fire kept
 */
export function followFor(rt, sc) {
  const se = rt.store.pending.session(sc.sessionId);
  if (!sc.follows || !se || se.retiredFork || rt.personas.forSession(se)?.child) return null;
  if (waitsOn(rt, sc.sessionId, sc.follows).length) return null;
  return { inMs: FOLLOW_MS, checks: { ...sc.follows, follow: Date.now() } };
}

/**
 * Ends the agent’s follow on a pull request it now waits on itself, so one change wakes it once. Answers what the new
 * wait keeps of it: the time before which a label change isn’t news.
 * @param {any} rt @param {string} sessionId @param {{ repo: string, number: number }} pr @returns {{ labelsSince?: number }}
 */
export function takeOver(rt, sessionId, pr) {
  const old = waitsOn(rt, sessionId, pr).find(isFollow);
  if (!old) return {};
  rt.cancelSchedule(old.id, 'replaced');
  return { labelsSince: old.checks.follow };
}
