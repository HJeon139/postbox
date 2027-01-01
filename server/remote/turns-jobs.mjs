// The background jobs turns left running on their hosts (#1614; designs/architecture/background-processes.md, “Hosts”).
// The host holds no end of a job: it says which of a turn’s jobs run when it’s asked (daemon-jobs.mjs). So while a
// session has one, its host stays connected and is asked every few seconds, and at once at each welcome, which is how
// an end that came while this computer slept or Postbox was down is found. A job’s end and its agent’s one wake are
// written together, so a restart finds both or neither.

import { recheckChild } from '../child-recheck.mjs';
import { clipText, httpError } from '../helpers.mjs';
import { endJob } from '../job-records.mjs';
import { linkOf, needHost, releaseHost } from './turns-need.mjs';
import { send } from './turns-shared.mjs';

/** @typedef {import('./turns.mjs').RemoteTurns} RemoteTurns */

/** How often a connected host is asked about the jobs it kept, as Postbox looks at its own (kept-jobs.mjs). */
export const JOBS_POLL_MS = 5000;

/** What the job’s row says when its host has no record of it. */
const LOST = 'Its host has no record of it any more, so Postbox can’t tell whether it still runs.';

/** Every job left running on a host, as written: one recorded behind a held commit is watched too. @param {RemoteTurns} rts @returns {any[]} */
const jobsOnHosts = (rts) => Object.values(rts.rt.store.pending.sessions()).flatMap((se) => (se.jobs ?? []).filter((/** @type {any} */ j) => j.host));

/** Keeps each host with a job connected and asked, and lets go of the others. @param {RemoteTurns} rts */
export function watchJobs(rts) {
  if (rts.closed) return;
  const jobs = jobsOnHosts(rts);
  const hosts = new Set(jobs.map((j) => j.host.hostId));
  for (const hostId of hosts)
    if (!rts.jobHosts.has(hostId)) {
      rts.jobHosts.add(hostId);
      needHost(rts, hostId);
    }
  for (const hostId of [...rts.jobHosts])
    if (!hosts.has(hostId)) {
      rts.jobHosts.delete(hostId);
      releaseHost(rts, hostId);
    }
  if (jobs.length && !rts.jobTimer) {
    rts.jobTimer = setInterval(() => askJobs(rts), rts.jobsPollMs);
    rts.jobTimer.unref?.();
  } else if (!jobs.length && rts.jobTimer) {
    clearInterval(rts.jobTimer);
    rts.jobTimer = null;
  }
}

/**
 * Asks each connected host, or one, which of its jobs still run; for one the person stopped, it asks for the stop again,
 * which is answered the same way, since the first may have been lost with the link.
 * @param {RemoteTurns} rts @param {string} [only]
 */
export function askJobs(rts, only) {
  const jobs = jobsOnHosts(rts).filter((j) => only === undefined || j.host.hostId === only);
  const turns = new Map(jobs.map((j) => [j.host.turn, j.host.hostId]));
  for (const [turn, hostId] of turns) {
    const stopping = jobs.filter((j) => j.host.turn === turn && j.stopping);
    for (const j of stopping) ask(rts, hostId, 'job-stop', { turn, job: j.id });
    if (!stopping.length) ask(rts, hostId, 'jobs', { turn });
  }
}

/** Sends a host a message if it’s connected now. @param {RemoteTurns} rts @param {string} hostId @param {string} type @param {Record<string, unknown>} body */
function ask(rts, hostId, type, body) {
  const link = linkOf(rts, hostId);
  return Boolean(link?.connected) && send(link, type, body);
}

/**
 * The host said which of a turn’s jobs run: one that doesn’t has ended. jobs: null when the host has no record to tell
 * by, so nobody knows whether they run.
 * @param {RemoteTurns} rts @param {string} hostId @param {string} turn @param {{ id: string, state: string }[] | null} jobs
 */
export function onJobs(rts, hostId, turn, jobs) {
  // Its turn isn’t over here yet, or is about to be read again from its start after a restart, which records its jobs
  // again: an end heard now would be heard twice. The next answer after it’s over says the same.
  if (rts.byTurn.has(turn) || rts.restoring.has(turn)) return;
  // A store that can’t be written ends nothing: the next answer after Retry does.
  if (!rts.rt.store.writable) return;
  const running = new Set((jobs ?? []).filter((j) => j.state === 'running').map((j) => j.id));
  for (const j of jobsOnHosts(rts)) if (j.host.hostId === hostId && j.host.turn === turn && !running.has(j.id)) ended(rts, j, jobs === null);
  watchJobs(rts);
}

/** What a job’s agent is told at its end, or when the host has lost track of it. @param {any} job @param {boolean} lost */
function endText(job, lost) {
  const name = `Your background job ${job.id} (\`${clipText(job.command, 200)}\`)`;
  const output = job.outputFile ? ` Its output is in ${job.outputFile}.` : '';
  if (lost)
    return `Postbox lost track of ${name.replace(/^Your/, 'your')}: its host has no record of it, so it may still run.${output} Check its output and its process before you start it again.`;
  return `${name} has ended. If your CLI says it was stopped, that’s only because your turn had ended: the job ran on.${output} Read it, and finish what you left for when it ended.`;
}

/** A job on a host ended, or was lost: recorded, and its agent woken once, unless the person stopped it. @param {RemoteTurns} rts @param {any} job @param {boolean} lost */
function ended(rts, job, lost) {
  const { rt } = rts;
  if (job.stopping) return endJob(rt, job.sessionId, job.id, 'stopped', null, { by: job.stoppedBy === 'postbox' ? null : 'you' });
  endJob(rt, job.sessionId, job.id, lost ? 'stopped' : 'done', lost ? LOST : null, { tell: false });
  const se = rt.store.pending.session(job.sessionId);
  if (!se || se.retiredFork) return;
  const message = { kind: 'notice', text: endText(job, lost) };
  rt.delivery.send({ sessionId: se.id, threadId: job.threadId, source: 'check', text: lost ? 'Background job lost' : 'Background job ended', message });
}

/** The person’s Stop on a job on a host: it’s recorded as stopped once the host says it’s gone. @param {RemoteTurns} rts @param {any} job */
export function stopHostJob(rts, job) {
  if (!ask(rts, job.host.hostId, 'job-stop', { turn: job.host.turn, job: job.id }))
    throw httpError(409, `${rts.rt.s.hosts?.[job.host.hostId]?.name ?? 'The host'} isn’t connected, so Postbox can’t stop that job now. Try again once it is.`);
  rts.rt.sessions.update(job.sessionId, (/** @type {any} */ s) => ({
    jobs: (s.jobs ?? []).map((/** @type {any} */ j) => (j.id === job.id ? { ...j, stopping: true } : j)),
  }));
  // A job stopping no longer holds a child whose turn failed (child-waits.mjs, workLeft): it closes now, whenever the host
  // says the job has gone (#2548).
  recheckChild(rts.rt, job.sessionId);
  return { ok: true };
}

/**
 * A turn was stopped after its jobs were recorded as left running, and before it had ended here: Stop stops them too,
 * and their end wakes no one. The plain stop that goes to the host stops them there (daemon-jobs.mjs, stopLeft).
 * @param {RemoteTurns} rts @param {string} sessionId @param {Set<string>} turns  the host turns it ran as @param {boolean} byPerson
 */
export function stopJobsOf(rts, sessionId, turns, byPerson) {
  const stopped = { stopping: true, ...(byPerson ? {} : { stoppedBy: 'postbox' }) };
  if (!jobsOnHosts(rts).some((j) => j.sessionId === sessionId && turns.has(j.host.turn))) return;
  rts.rt.sessions.update(sessionId, (/** @type {any} */ s) => ({
    jobs: (s.jobs ?? []).map((/** @type {any} */ j) => (j.host && turns.has(j.host.turn) ? { ...j, ...stopped } : j)),
  }));
}

/** Sessions are being deleted: their jobs on hosts are stopped, where the host is connected. @param {RemoteTurns} rts @param {string[]} sessionIds */
export function dropJobs(rts, sessionIds) {
  for (const j of jobsOnHosts(rts)) {
    if (!sessionIds.includes(j.sessionId)) continue;
    ask(rts, j.host.hostId, 'job-stop', { turn: j.host.turn, job: j.id });
    endJob(rts.rt, j.sessionId, j.id, 'stopped', 'Its session was deleted.', { tell: false });
  }
  watchJobs(rts);
}

/** Whether a background job was left running on a host, which keeps it from being renamed (busyOn). @param {RemoteTurns} rts @param {string} hostId */
export const hasJobs = (rts, hostId) => jobsOnHosts(rts).some((j) => j.host.hostId === hostId);

/** Postbox removed itself from a host, which stopped the jobs it kept there. @param {RemoteTurns} rts @param {string} hostId */
export function hostGone(rts, hostId) {
  for (const j of jobsOnHosts(rts)) if (j.host.hostId === hostId) endJob(rts.rt, j.sessionId, j.id, 'stopped', 'Its host was removed from Postbox.');
  watchJobs(rts);
}

/** At the start: each host with a job is asked again, and a job on a host that’s gone can’t be followed. @param {RemoteTurns} rts */
export function restoreJobs(rts) {
  for (const j of jobsOnHosts(rts))
    if (!rts.hosts || !rts.rt.s.hosts?.[j.host.hostId])
      endJob(rts.rt, j.sessionId, j.id, 'stopped', 'Postbox can’t reach its host any more. It may still be running there.');
  watchJobs(rts);
}
