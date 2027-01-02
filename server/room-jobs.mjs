// What the room’s agents left running, and an agent’s Stop of its own (#1606). The owner decided, 1 January 2027: any
// agent lists what the room’s agents left running and who started it; an agent stops only its own, and asks the owning
// agent about the rest (designs/architecture/background-processes.md, “Stopping a job”). The room is the conversation:
// its agents and its temporary agents, whichever thread they speak in.

import { clipText } from './helpers.mjs';
import { liveGroups, processesNow } from './kept-jobs.mjs';

/** The sessions of the conversation a thread belongs to. @param {any} rt @param {string} threadId */
const roomSessions = (rt, threadId) => rt.sessions.in(rt.threads.lineage(threadId).at(-1));

// A process that leaves its command’s group is in no record (background-processes.md, “Whose process is this?”), so an
// agent reading an empty list would tell the person nothing runs: every answer says what it can’t see.
const UNLISTED =
  'This lists only the jobs Postbox recorded. A process that detached from the command that started it isn’t among them, so an empty list doesn’t mean nothing runs: look for one by its command’s name, with `ps -eo pid,pgid,ppid,command | grep <name>`.';

/**
 * read_jobs: each job of the room’s agents, whose it is, the command and turn that started it, since when, where, and
 * whether it runs, and what it can’t see. No process group numbers: an agent stops its own with stop_job.
 * @param {any} rt @param {string} sessionId  the caller’s @param {string} threadId  where its turn speaks
 */
export async function readJobs(rt, sessionId, threadId) {
  const all = roomSessions(rt, threadId).flatMap((se) => (se.jobs ?? []).map((/** @type {any} */ j) => ({ se, j })));
  const local = all.some(({ j }) => j.kept && !j.host);
  const procs = local ? await processesNow(rt) : [];
  const jobs = all.map(({ se, j }) => ({
    id: j.id,
    agent: `@${se.handle}`,
    yours: se.id === sessionId,
    command: clipText(String(j.command ?? ''), 1000),
    turn: j.turnId,
    since: new Date(j.startedAt).toISOString(),
    where: j.host ? (rt.s.hosts?.[j.host.hostId]?.name ?? 'a host') : 'this computer',
    running: runs(j, procs),
  }));
  return { ok: true, results: { jobs, unlisted: UNLISTED } };
}

/**
 * Whether a job runs: one under its CLI or on a host until that reports its end, a kept one while a group still its own
 * has a process in it. null when Postbox couldn’t list the processes, so it can’t say.
 * @param {any} j @param {import('./adapters/process-group.mjs').Proc[] | null} procs
 */
function runs(j, procs) {
  if (!j.kept || j.host) return true;
  if (!procs) return null;
  return liveGroups(j, procs).length > 0;
}

/**
 * stop_job: the caller’s own job, through the person’s Stop (kept-jobs.mjs, stopJob), which signals only the groups
 * still the job’s. Another agent’s is refused, naming its owner, before anything is looked up or signaled.
 * @param {any} rt @param {string} sessionId  the caller’s, from its turn’s token @param {string} threadId @param {{ id?: unknown }} args
 */
export async function stopOwnJob(rt, sessionId, threadId, args) {
  const id = typeof args?.id === 'string' ? args.id : '';
  if (!id) return { ok: false, message: 'stop_job needs the id of a job of yours, as read_jobs lists it.' };
  if (!(rt.session(sessionId).jobs ?? []).some((/** @type {any} */ j) => j.id === id)) {
    const owner = roomSessions(rt, threadId).find((se) => se.id !== sessionId && (se.jobs ?? []).some((/** @type {any} */ j) => j.id === id));
    if (owner) return { ok: false, message: `Job ${id} is @${owner.handle}’s, and an agent stops only its own. Ask @${owner.handle} to stop it.` };
    return { ok: false, message: `You have no job ${id} running: it has ended, or it isn’t yours. read_jobs lists what runs now.` };
  }
  // A job still running under the agent’s own host turn stops with that turn (runtime.mjs, stopJob): the agent, not the
  // person, is asking, so it’s told to use its own tool rather than to Stop itself.
  const job = (rt.session(sessionId).jobs ?? []).find((/** @type {any} */ j) => j.id === id);
  const turn = rt.turns.get(sessionId);
  if (!job.kept && turn?.id === job.turnId && turn.remote)
    return { ok: false, message: 'A job on a host stops with its turn. Stop it with your harness’s own tool.' };
  try {
    const r = await rt.stopJob(sessionId, id, 'agent');
    if (r?.stopped === 0) return { ok: true, message: `Job ${id} had ended: nothing of it was running, so Postbox signaled nothing.` };
    return { ok: true, message: `Postbox is stopping job ${id}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}
