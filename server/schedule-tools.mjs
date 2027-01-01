// schedule_wake and cancel_wake (#458), the tools. schedule_wake asks to be woken later. cancel_wake: an agent cancels a
// wake it scheduled with schedule_wake, which gave it the wake’s id, once it has finished the work the wake was for. It
// reaches only that session’s own pending wakes, and cancels as the person’s Cancel does (Runtime.cancelSchedule): the
// schedule line reads canceled, and no turn starts.

import { PENDING_WAKES } from '../shared/limits.mjs';
import { checksName, checksOf, sinceFor } from './checks-wake.mjs';
import { hasGh } from './checks-wake-gh.mjs';
import { echoedId } from './helpers.mjs';
import { isFollow, takeOver } from './pr-follow.mjs';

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
 * What checks that ended before the call do on a first wait (sinceFor’s first; #2643), whose checks start at its
 * call or, after a last wait that couldn’t read the checks, where that one’s checks started.
 * @param {number} start  where this wait’s checks start @param {number} now  the call
 */
function firstWait(start, now) {
  const from =
    start < Math.floor(now / 1000) * 1000 ? `${new Date(start).toISOString()}, where your last wait on it, which couldn’t read them, left off,` : 'now';
  return `Checks that had all passed before ${from} don’t wake you, except one with no end time, such as a commit status, which the first read can’t tell from one that just ended. If one had failed or been canceled, the first read that finds none still running wakes you with it, within a minute if none is. If it has no checks, the first read wakes you to say so.`;
}
/** What they do on a later wait. */
const LATER_WAIT =
  'Checks that had ended before your last wait on it last read them (or, if it never could, before where that wait’s checks started from) don’t wake you, nor does a commit status that hasn’t changed since Postbox last read it for you, nor a pull request with no checks.';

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
  // Pending: not yet fired. A running one is its turn, and a fired one is gone from schedules (#362). A follow is Postbox’s own.
  const pending = Object.values(rt.store.pending.schedules()).filter((sc) => sc.sessionId === sessionId && !sc.running && !isFollow(sc)).length;
  if (pending >= PENDING_WAKES)
    return {
      ok: false,
      message: `You have ${pending} pending wakes, the most one agent can have, so this one wasn’t scheduled. Cancel one you no longer need with cancel_wake to free a place.`,
    };
  const minutes = +in_minutes || (pr ? CHECKS_LIMIT_MIN : 1);
  // since: what happened on the pull request before it isn’t news to this wake (#2643); checksSince, where the
  // checks start elsewhere, does that for the checks (#2714).
  const now = Date.now();
  const from = pr && { ...takeOver(rt, sessionId, pr), ...sinceFor(sessionId, pr, now) };
  const checksWait = pr ? { checks: { ...pr, ...from } } : {};
  const sc = rt.schedule(sessionId, { inMs: Math.round(minutes * 60000), note, ...checksWait });
  const until = new Date(sc.at).toISOString();
  if (pr)
    return {
      ok: true,
      message: `You’ll be woken, with what it was, when ${checksName(pr)}’s checks end or it gets a review or a label change, or at ${until} if none comes. After that turn Postbox goes on watching it for you, with no further call, until it’s merged or closed, and wakes you at each of these. ${from?.first ? firstWait(from.checksSince ?? from.since, now) : LATER_WAIT} A review by the repository’s owner, a member of its organization or a collaborator, or a label change, does, from where your last wait on it left off, or else from now, even one you make. Postbox reads the pull request meanwhile and tells you of each of these, so you needn’t look for them yourself. Its id is ${sc.id}, for cancel_wake.`,
    };
  return { ok: true, message: `You’ll be woken at ${until}. Its id is ${sc.id}, for cancel_wake.` };
}
