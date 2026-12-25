// Each agent’s state, read from the room’s records and never stored, and never from what an agent said in chat: one
// state at a time, the first that holds (designs/rooms-at-scale.md, “Which state an agent shows”). The page reads it
// from public state alone, never the conversation’s work list, which grows with the room (#1155). A post of the
// agent’s still waiting in another agent’s inbox is no state of its own (#1975).

/** Session states of a live turn. */
const LIVE = new Set(['think', 'gen', 'tool']);
/** Remote-turn states in which the turn runs on its host, awaiting attach among them; stopping is read on its own. */
const ON_HOST = new Set(['running', 'waiting', 'lost']);

/**
 * @typedef {{ state: 'you'|'stopping'|'running'|'quota'|'retrying'|'failed'|'job'|'idle', detail: string, until?: number }} AgentState
 * until is the quota’s reset time, when the harness gave one, or when a retry goes.
 * detail is the step for running and the job’s label for job.
 */

/**
 * @param {any} se the agent’s session
 * @param {number} [now] the time to compare a quota’s reset time with
 * @returns {AgentState}
 */
export function agentState(se, now = Date.now()) {
  if (!se) return { state: 'idle', detail: '' };
  if (se.state === 'needs') return { state: 'you', detail: '' };
  if (se.state === 'stopping') return { state: 'stopping', detail: '' };
  if (LIVE.has(se.state) || ON_HOST.has(se.remoteTurn?.state)) return { state: 'running', detail: se.currentStep ?? '' };
  // A turn here runs while the host it left hasn’t confirmed its old turn stopped: running wins, as it’s at work.
  if (se.remoteTurn?.state === 'stopping') return { state: 'stopping', detail: '' };
  const until = se.quota?.until;
  if (quotaOut(se, now)) return { state: 'quota', detail: '', ...(until ? { until } : {}) };
  if (retryingNow(se)) return { state: 'retrying', detail: '', until: se.autoRetry?.at ?? se.wakeRetry.at };
  if (se.state === 'failed') return { state: 'failed', detail: '' };
  const job = jobOf(se);
  if (job) return { state: 'job', detail: job };
  return { state: 'idle', detail: '' };
}

/**
 * Whether the agent is out of quota now: marked, and its reset, if the harness gave one, not past (#442).
 * @param {any} se @param {number} [now]
 */
export const quotaOut = (se, now = Date.now()) => Boolean(se?.quota) && (se.quota.until == null || se.quota.until > now);

/** Whether the agent’s failed turn waits to go again on its own (#1713), or its scheduled wake does (#466). @param {any} se */
export const retryingNow = (se) => se?.state === 'failed' && (Number.isFinite(se.autoRetry?.at) || Number.isFinite(se.wakeRetry?.at));

/** The label of the agent’s newest background job still running, from its session’s bounded list. */
function jobOf(se) {
  const jobs = Array.isArray(se.jobs) ? se.jobs : [];
  for (let i = jobs.length - 1; i >= 0; i--) if (jobs[i].state === 'running') return jobs[i].label ?? 'Background job';
  return null;
}
