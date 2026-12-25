// What your Stop asks about an agent’s background jobs (#129): which running jobs it counts, and its words.

import { nestedJobs } from './agent-nesting.mjs';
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

/** How many jobs an agent’s Stop would ask about now. A remote turn’s stop with it (#120). @param {any} rt @param {string} id */
function jobsNow(rt, id) {
  const turn = rt.turns.get(id);
  if (turn) return turn.remote ? 0 : jobsOf(rt, id, turn).length;
  return rt.running.executionOf(id)?.outlived ? processJobs(rt, id).length : 0;
}

/**
 * Stop asks first about its running jobs, counting those of the agents nested under it, which its answer reaches too
 * (#2594). @param {any} rt @param {any} se @param {number} own @param {string | null} turnId
 */
export function askAboutJobs(rt, se, own, turnId) {
  const nested = nestedJobs(rt, se.id, (id) => jobsNow(rt, id));
  const ask = { jobs: own + nested, text: stopAskText(se.handle, own, nested), turnId };
  rt.sessions.update(se.id, { stopAsk: { ...ask, at: Date.now() } });
  return { ask };
}

/** What Postbox asks when you stop an agent whose background jobs are running. @param {string} handle @param {number} n @param {number} [nested] */
export function stopAskText(handle, n, nested = 0) {
  const jobs = (/** @type {number} */ k) => (k === 1 ? '1 background job' : `${k} background jobs`);
  const also = nested ? `, and the agents nested under it have ${jobs(nested)}` : '';
  return `@${handle} has ${jobs(n)} running${also}. Stop ${n + nested === 1 ? 'it' : 'them'} too?`;
}
