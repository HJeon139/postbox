// schedule_wake and cancel_wake (#458), the tools. schedule_wake asks to be woken later; moved from server/runtime.mjs,
// whose toolsFor calls it, to keep runtime.mjs under its ceiling. cancel_wake: an agent cancels a wake it scheduled with
// schedule_wake, which gave it the wake's id, once it has finished the work the wake was for. It reaches only that
// session's own pending wakes, and cancels as the person's Cancel does (Runtime.cancelSchedule): the schedule line reads
// canceled, and no turn starts.

import { PENDING_WAKES } from '../shared/limits.mjs';
import { checksName, checksOf, hasGh } from './checks-wake.mjs';
import { echoedId } from './helpers.mjs';

/** cancel_wake { id }, the tool, for the session rt.toolsFor made it for. @param {any} rt @param {string} sessionId @param {{ id?: unknown }} args */
export function cancelWake(rt, sessionId, { id } = {}) {
  const sc = typeof id === 'string' ? rt.store.pending.schedule(id) : null;
  // Another agent's wake reads as one that doesn't exist, so an id says nothing about anyone else's schedule.
  if (!sc || sc.sessionId !== sessionId)
    return { ok: false, message: `You have no pending wake with the id “${echoedId(id)}”: it fired already, was canceled, or isn’t yours.` };
  rt.cancelSchedule(sc.id);
  return { ok: true, message: `Canceled your wake for ${new Date(sc.at).toISOString()}.` };
}

/** How long a checks wake waits, with no in_minutes, before it wakes its agent anyway: longer than any CI run here. */
const CHECKS_LIMIT_MIN = 360;

/**
 * schedule_wake { in_minutes, note, checks }, the tool, for the session rt.toolsFor made it for. With checks, the wake
 * fires when that pull request’s checks end, or a review or label change arrives, and in_minutes is its limit
 * (checks-wake.mjs).
 * @param {any} rt @param {string} sessionId @param {{ in_minutes?: any, note?: any, checks?: any }} args
 * @param {() => boolean} [ghFound]  whether gh is here to read the checks
 */
export function scheduleWakeTool(rt, sessionId, { in_minutes, note, checks }, ghFound = hasGh) {
  const pr = checks == null || checks === '' ? null : checksOf(checks);
  if (checks != null && checks !== '' && !pr)
    return {
      ok: false,
      message: `checks takes a GitHub pull request, as https://github.com/owner/name/pull/12 or owner/name#12, so this wake wasn’t scheduled.`,
    };
  if (!pr && in_minutes == null) return { ok: false, message: 'schedule_wake takes in_minutes, or checks, so no wake was scheduled.' };
  if (pr && !ghFound())
    return {
      ok: false,
      message: `Postbox reads checks with GitHub’s gh, which isn’t installed here, so this wake wasn’t scheduled. Schedule a timed wake with in_minutes instead.`,
    };
  // Pending: not yet fired. A running one is its turn, and a fired one is gone from schedules (#362).
  const pending = Object.values(rt.store.pending.schedules()).filter((sc) => sc.sessionId === sessionId && !sc.running).length;
  if (pending >= PENDING_WAKES)
    return {
      ok: false,
      message: `You have ${pending} pending wakes, the most one agent can have, so this one wasn’t scheduled. Cancel one you no longer need with cancel_wake to free a place.`,
    };
  const minutes = +in_minutes || (pr ? CHECKS_LIMIT_MIN : 1);
  // since: what happened on the pull request before now isn’t news to this wake (#2643). GitHub’s times are whole
  // seconds, so it starts at this second’s start: a review in the same second as the call isn’t missed.
  const since = Math.floor(Date.now() / 1000) * 1000;
  const sc = rt.schedule(sessionId, { inMs: Math.round(minutes * 60000), note, ...(pr ? { checks: { ...pr, since } } : {}) });
  const until = new Date(sc.at).toISOString();
  if (pr)
    return {
      ok: true,
      message: `You’ll be woken once, with what it was, when ${checksName(pr)}’s checks end or it gets a review or a label change, or at ${until} if none comes. Checks that had ended before now don’t wake you, and a label you change from now on does. Postbox reads them meanwhile, so don’t look yourself. Its id is ${sc.id}, for cancel_wake.`,
    };
  return { ok: true, message: `You’ll be woken at ${until}. Its id is ${sc.id}, for cancel_wake.` };
}
