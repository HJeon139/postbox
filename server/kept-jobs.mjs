// The background jobs Postbox kept running after a Stop (#129, #164): which they are, the poll that sees one end, and
// their own Stop. Each function takes the runtime first.

import { runsCommand } from '../shared/tool-shells.mjs';
import { stopPgid } from './adapters/process-group.mjs';
import { httpError, sameToken } from './helpers.mjs';
import { wakeForStoppedJobs } from './live-wakes.mjs';
import { whenWritable } from './store-wait.mjs';

/** How often Postbox checks whether a background job it kept running has ended (#129). */
const KEPT_POLL_MS = 5000;

/** The kept jobs, everywhere: pending, so one kept behind a held commit is watched, and stopped (#623). */
export function keptJobs(rt) {
  return Object.values(rt.store.pending.sessions()).flatMap((se) => (se.jobs ?? []).filter((j) => j.kept && keptGroupsOf(j).length));
}

/** Checks on the jobs Postbox kept running, until none is left: one whose process group is gone has ended. */
export function watchKept(rt) {
  if (rt.keptPoll) return;
  rt.keptPoll = setInterval(() => rt.pollKept(), KEPT_POLL_MS);
  rt.keptPoll.unref?.();
}
/**
 * The processes on this computer, or null when Postbox couldn’t list them. listProcesses gives [] when ps fails or passes
 * its time limit, and a list ps made is never empty, since ps is in it: an empty list shows no job has ended (#1606).
 * @param {any} rt @returns {Promise<import('./adapters/process-group.mjs').Proc[] | null>}
 */
export async function processesNow(rt) {
  const procs = await rt.listProcesses().catch(() => null);
  return procs?.length ? procs : null;
}

export async function pollKept(rt) {
  if (!rt.store.writable) return; // a job’s end is recorded at the next tick after Retry, not into memory only
  if (!rt.keptJobs().length) return;
  const epoch = rt.store.epoch;
  const procs = await processesNow(rt);
  // Unlisted, or closed or another history installed while listing: this tick applies nothing; the next one looks again.
  if (!procs || !rt.store.writable || rt.store.epoch !== epoch) return;
  for (const j of rt.keptJobs()) if (!liveGroups(j, procs).length) rt.endJob(j.sessionId, j.id, 'done');
  if (!rt.keptJobs().length && rt.keptPoll) {
    clearInterval(rt.keptPoll);
    rt.keptPoll = null;
  }
}

/**
 * Stops a session’s kept jobs, when it’s deleted for good or Postbox shuts down (rt.closing): nothing else would know of
 * them. At a shutdown, a job its agent’s own command left was promised a wake at its end, so its agent is woken once
 * after the start instead (live-wakes.mjs; designs/architecture/background-processes.md, “Ending the turn at the reply”).
 * A shutdown waits for the ones it stopped to go (background-processes.md, “Shutdown and restart”).
 * @param {any} rt @param {string[]} sessionIds @param {string} why
 * @returns {Promise<boolean>} false when it couldn’t list the processes, and so signaled nothing
 */
export async function stopKeptJobs(rt, sessionIds, why) {
  const shutdown = rt.closing === true;
  const jobs = rt.keptJobs().filter((j) => sessionIds.includes(j.sessionId));
  if (!jobs.length) return true;
  const epoch = rt.store.epoch;
  const procs = await processesNow(rt);
  // Unlisted, a shutdown too signals nothing and ends no record: no group can be confirmed as the job’s. The record stays
  // until this Postbox stops, and the next start ends it as stopped without listing (expireStaleJobs): the job may run on
  // untracked. A deleted session’s records go with it.
  if (!procs) {
    const which = jobs.length === 1 ? 'the background job' : `any of the ${jobs.length} background jobs`;
    console.error(`Postbox couldn’t list processes, so it didn’t stop ${which} it kept running.`);
    return false;
  }
  const stopped = jobs.filter((j) => liveGroups(j, procs).length);
  for (const j of jobs) {
    for (const g of liveGroups(j, procs)) stopPgid(g.pgid, { kill: rt.signalProcess });
    // The kill stands. The record is written only to the store this began on, and otherwise skipped, not held: the
    // session is being purged or Postbox is stopping. A skipped record leaves the job listed as kept in what the disk
    // holds: the next poll after Retry ends it as done, its groups gone, and a restart as stopped (critic’s and gpt’s reads).
    if (!rt.store.writable || rt.store.epoch !== epoch) continue;
    // At a shutdown, one already gone had ended by itself since the last poll: its end, not a stop, with its wake.
    if (shutdown && !stopped.includes(j)) rt.endJob(j.sessionId, j.id, 'done');
    else rt.endJob(j.sessionId, j.id, 'stopped', why, { tell: !(shutdown && j.left) });
  }
  if (shutdown) await untilGone(rt, stopped, 'What Postbox kept running');
  if (!shutdown || !rt.store.writable || rt.store.epoch !== epoch) return true;
  const left = stopped.filter((j) => j.left);
  for (const sessionId of new Set(left.map((j) => j.sessionId)))
    wakeForStoppedJobs(
      rt,
      sessionId,
      left.filter((j) => j.sessionId === sessionId),
      'shutdown',
      { wake: false },
    );
  return true;
}

/** How long a leaving agent’s jobs, or the ones a shutdown stopped, get to end: past the SIGKILL that follows the first signal. */
const LEFT_MS = 5000;

/** Stops the jobs kept for a temporary agent that’s leaving, and waits for them to end (#1606). @param {any} rt @param {string} sessionId */
export async function endLeft(rt, sessionId) {
  const jobs = keptJobs(rt).filter((j) => j.sessionId === sessionId);
  if (!jobs.length) return;
  // None was told to stop when the processes couldn’t be listed: there’s nothing to wait for, and stopKeptJobs said so.
  if (await stopKeptJobs(rt, [sessionId], 'Its agent left the room.')) await untilGone(rt, jobs, 'What a temporary agent left running');
}

/** Waits, up to LEFT_MS, for stopped jobs’ groups to go. @param {any} rt @param {any[]} jobs @param {string} what  for the log */
async function untilGone(rt, jobs, what) {
  if (!jobs.length) return; // none was told to stop: there’s nothing to wait for, listed or not
  let listed = false;
  for (const until = Date.now() + LEFT_MS; Date.now() < until; ) {
    const procs = await processesNow(rt);
    listed = procs !== null;
    // A list that couldn’t be read shows nothing gone: it waits on, and never past LEFT_MS, so the close doesn’t hang.
    if (procs && !jobs.some((j) => liveGroups(j, procs).length)) return;
    await new Promise((done) => setTimeout(done, 100));
  }
  // Only a list read last shows they hadn’t ended. Unread, it isn’t known, and nothing is left to do: a warning, no error.
  if (listed) console.error(`${what} hadn’t ended ${LEFT_MS / 1000} s after it was told to.`);
  else console.warn(`${what} was told to stop, but Postbox couldn’t list processes to see whether it had ended.`);
}

/**
 * A background job’s own Stop (#129). One Postbox kept running is signaled by its process group; one still under its
 * agent’s CLI is found there by the adapter, and the CLI reports how it ended. by: 'you', the person’s Stop, or
 * 'agent', its own agent’s stop_job (room-jobs.mjs), which Postbox doesn’t report as the person’s.
 * @param {any} rt @param {string} sessionId @param {string} jobId @param {'you' | 'agent'} [by]
 */
export async function stopJob(rt, sessionId, jobId, by = 'you') {
  const se = rt.session(sessionId);
  const job = (se.jobs ?? []).find((j) => j.id === jobId);
  if (!job) throw httpError(409, 'That background job already ended.');
  if (job.host) return rt.remote.stopHostJob(job);
  if (job.kept) return stopKept(rt, job, by);
  const turn = rt.turns.get(sessionId);
  // Under the CLI still running it: the job’s own turn’s, or the live process it ran on in (live-process.mjs),
  // whichever of its turns started it (#1975). That process is reached with no turn running, or from a later turn
  // running in it, which holds its token; never from a turn in another process, nor once it’s being ended (#1606).
  const live = rt.running.executionOf(sessionId);
  const inLive = live?.outlived && !live.retiring && (!turn || sameToken(live.token, turn.token));
  /** @type {((job: { id: string, command: string }) => Promise<any>) | null} */
  let stopJob = null;
  // A later turn in the process hands over no controls of its own (claude-live.mjs, admit): the process’s reach its jobs.
  if (turn?.id === job.turnId && turn.control?.stopJob) stopJob = turn.control.stopJob;
  else if (inLive) stopJob = live.control.stopJob;
  const instead = by === 'agent' ? 'Stop it with your harness’s own tool.' : `Stop @${se.handle} to stop it.`;
  if (typeof stopJob !== 'function') throw httpError(409, `Postbox can’t reach that job’s process. ${instead}`);
  const mark = (stopping) =>
    rt.sessions.update(sessionId, { jobs: (rt.s.sessions[sessionId]?.jobs ?? []).map((j) => (j.id === jobId ? { ...j, stopping } : j)) });
  mark(true);
  const pgid = await stopJob({ id: job.id, command: job.command });
  if (!pgid) {
    mark(false);
    throw httpError(409, `Postbox couldn’t find that job’s process. ${instead}`);
  }
  return { ok: true };
}

/**
 * Stops a job Postbox kept running, by the groups still its own: one that ended may have left its id to another
 * process. Its agent’s stop_job signals nothing when one of those groups is also another agent’s job: only the record
 * says whose a group is once its leader is gone, and an agent stops only its own (#1606).
 * @param {any} rt @param {any} job @param {'you' | 'agent'} by
 */
async function stopKept(rt, job, by) {
  const procs = await processesNow(rt);
  if (!procs) throw httpError(409, 'Postbox couldn’t list this computer’s processes, so it stopped nothing. Try again.');
  const stopped = new Set(liveGroups(job, procs).map((g) => g.pgid));
  const shares = (/** @type {any} */ o) => liveGroups(o, procs).some((g) => stopped.has(g.pgid));
  const other = by === 'agent' ? keptJobs(rt).find((o) => o.sessionId !== job.sessionId && shares(o)) : null;
  if (other) {
    // Its owner is only named, in an answer that leaves the process, so it’s read published (store.md, “The pending read”).
    const owner = rt.s.sessions[other.sessionId]?.handle;
    const whose = owner ? `@${owner}’s` : 'another agent’s';
    throw httpError(409, `Its processes are ${whose} job ${other.id} too, so Postbox stopped nothing. Ask ${owner ? `@${owner}` : 'its agent'} to stop it.`);
  }
  for (const pgid of stopped) stopPgid(pgid, { kill: rt.signalProcess });
  // The kill stands; how it ended is written once writes are open, so Retry doesn’t leave it to pollKept as done. The
  // agent that stopped it hears so in its tool’s answer, not again on its next turn.
  const person = by === 'you';
  whenWritable(rt, () => rt.endJob(job.sessionId, job.id, 'stopped', null, { by: person ? 'you' : null, tell: person }));
  // Another kept job Postbox couldn’t tell apart from it shares those groups, still its own (#164): it stopped with them (#167).
  const why = `Postbox couldn’t tell its processes from those of the background job “${job.label}”, so stopping that job stopped this one too.`;
  // Only when every group still its own was signaled: one left running keeps the job listed, so it can be stopped.
  // Its record waits for open writes too, as the job’s own does.
  for (const o of keptJobs(rt)) {
    const own = liveGroups(o, procs);
    if (own.length && own.every((g) => stopped.has(g.pgid)))
      whenWritable(rt, () => rt.endJob(o.sessionId, o.id, 'stopped', why, { by: person ? 'you' : null }));
  }
  return { ok: true, stopped: stopped.size };
}

/**
 * A kept job’s process groups, with their leaders’ command lines when it was kept (#164). A job kept before those were
 * recorded has only its pgid, and one kept before #1606 has ps’s STAT padding before the command. Bounded and checked:
 * these come from an adapter, or from saved state.
 * @param {{ pgid?: unknown, groups?: unknown }} job
 * @returns {{ pgid: number, command: string|null }[]}
 */
export function keptGroupsOf(job) {
  const ok = (n) => Number.isInteger(n) && n > 1;
  if (Array.isArray(job.groups))
    return job.groups
      .filter((g) => ok(g?.pgid))
      .slice(0, 20)
      .map((g) => ({ pgid: g.pgid, command: typeof g.command === 'string' ? g.command.trimStart().slice(0, 8000) : null }));
  return ok(job.pgid) ? [{ pgid: /** @type {number} */ (job.pgid), command: null }] : [];
}

/**
 * A kept job’s groups that are still its own: something is in them, and the leader, if still there, is the process it
 * was when the job was kept (or, for a job from before that was recorded, runs the job’s command). A group can’t lose
 * its id while anything is in it, but once it’s empty the id can go to another.
 * @param {{ pgid?: number, groups?: unknown, command: string }} job @param {import('./adapters/process-group.mjs').Proc[]} procs
 */
export function liveGroups(job, procs) {
  return keptGroupsOf(job).filter((g) => {
    const members = procs.filter((p) => p.pgid === g.pgid);
    const leader = members.find((p) => p.pid === g.pgid);
    return members.length > 0 && (!leader || (g.command !== null ? leader.command === g.command : runsCommand(leader, job.command)));
  });
}
