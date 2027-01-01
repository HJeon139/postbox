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
 * (#2594). What it asks about, which its answer carries back: the running turn (turnId), or with none, the process
 * running on past its last turn (idleAfter, that turn’s id), so the answer stops nothing once a turn has run in it since (#2846).
 * @param {any} rt @param {any} se @param {number} own @param {{ turnId: string } | { idleAfter: string }} about
 */
export function askAboutJobs(rt, se, own, about) {
  const nested = nestedJobs(rt, se.id, (id) => jobsNow(rt, id));
  // `at` goes back with the answer too: the page answers the newer of this and its copy of the session, whose event may land later (#2846).
  const ask = { jobs: own + nested, text: stopAskText(se.handle, own, nested), turnId: null, ...about, at: Date.now() };
  rt.sessions.update(se.id, { stopAsk: ask });
  return { ask };
}

/** What Postbox asks when you stop an agent whose background jobs are running. @param {string} handle @param {number} n @param {number} [nested] */
export function stopAskText(handle, n, nested = 0) {
  const jobs = (/** @type {number} */ k) => (k === 1 ? '1 background job' : `${k} background jobs`);
  const also = nested ? `, and the agents nested under it have ${jobs(nested)}` : '';
  return `@${handle} has ${jobs(n)} running${also}. Stop ${n + nested === 1 ? 'it' : 'them'} too?`;
}
