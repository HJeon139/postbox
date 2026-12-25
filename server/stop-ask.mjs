// What your Stop asks about an agent’s background jobs (#129): which running jobs it counts, and its words.

import { runningJobs } from './job-records.mjs';
import { processJobs } from './live-stop.mjs';

/**
 * The running jobs a Stop of `turn` asks about and can keep: its own, or, in a process that outlived an earlier turn,
 * every job the process runs, since stopping the turn stops the process (a Monitor an earlier turn started included).
 * @param {any} rt @param {string} sessionId @param {any} turn
 */
export function jobsOf(rt, sessionId, turn) {
  return rt.running.executionOf(sessionId)?.outlived ? processJobs(rt, sessionId) : runningJobs(rt, sessionId, turn.id);
}

/** What Postbox asks when you stop an agent whose background jobs are running (#129). */
export function stopAskText(handle, n) {
  return `@${handle} has ${n === 1 ? '1 background job' : `${n} background jobs`} running. Stop ${n === 1 ? 'it' : 'them'} too?`;
}
