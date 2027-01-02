// Background jobs that outlive their turn on this host (#1614; designs/architecture/background-processes.md, “Hosts”).
// Postbox ends a turn whose reply has come while its shell jobs run on: `stop` with the jobs to keep ends the CLI and
// leaves them. Each job’s process groups are recorded first, so whether one still runs can be answered at any time, by
// this daemon or a later one, with nothing to watch and no end to store: `jobs` asks, and `job-stop` stops one.

import { promises as fsp, mkdirSync } from 'node:fs';
import { DIR_MODE, FILE_MODE, TURN_FILES, validateRunnerRecord } from '../../../shared/remote-protocol.mjs';
import { KEEP_QUIET_MS } from './daemon-constants.mjs';
import { readExit, readJson, sizeOf, writeAtomic } from './daemon-files.mjs';
import { signal } from './daemon-kill.mjs';
import { fail, send } from './daemon-reply.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */
/** @typedef {import('./proc-jobs.mjs').Job} Job */

/**
 * Ends a turn’s CLI after its reply and keeps its jobs, once it has been quiet for KEEP_QUIET_MS, so its own record of
 * the reply is written. On a timer, since the connection’s other messages wait for this one, other turns’ included;
 * whatever comes meanwhile (more output, Stop, a later request) is seen when it fires. A turn that has ended is only
 * answered for.
 * @param {Daemon} d @param {Conn} c @param {{ turn: string, keep: { id: string, command: string }[], at: number }} m
 * @param {() => void} over  called once the turn is over
 */
export async function stopKeeping(d, c, m, over) {
  if (!(await liveRunner(d, m.turn))) {
    await sendJobs(d, c, m.turn);
    return over();
  }
  d.timers.setTimeout(async () => {
    // A connection that went asks again at its next welcome, or reads the turn from its start after a restart.
    if (d.closed || d.removing || c.closed) return;
    try {
      if (await endKeeping(d, c, m)) over();
    } catch (e) {
      d.log(`Keeping the background jobs of turn ${m.turn} failed, so it runs on: ${e.stack ?? e.message}`);
    }
  }, KEEP_QUIET_MS);
}

/**
 * runner.json, while the turn hasn’t ended and it names its process still, with told false for one it can’t tell from
 * it, else null.
 * @param {Daemon} d @param {string} turn @returns {Promise<(import('../../../shared/remote-protocol.mjs').RunnerRecord & { told: boolean }) | null>}
 */
async function liveRunner(d, turn) {
  const runner = validateRunnerRecord(await readJson(d, d.p.turn(turn, TURN_FILES.runner)));
  if ((await readExit(d, turn)) || !runner.ok) return null;
  const same = await d.proc.sameProcess(runner.msg);
  return same === false ? null : { ...runner.msg, told: same === true };
}

/**
 * The end itself, if the turn is still where Postbox saw it and each job still runs; otherwise it runs on, and Postbox
 * decides again from what the turn writes next. Whether the turn is over. One whose jobs can’t be found runs on too:
 * losing a job is worse than waiting for it.
 * @param {Daemon} d @param {Conn} c @param {{ turn: string, keep: { id: string, command: string }[], at: number }} m @returns {Promise<boolean>}
 */
async function endKeeping(d, c, m) {
  const { turn } = m;
  const runner = await liveRunner(d, turn);
  if (!runner) return false;
  // Its CLI is SIGKILLed below, so one that can’t be told runs on, as when the processes can’t be listed (#1606).
  if (!runner.told) {
    fail(
      c,
      'internal',
      `Postbox can’t tell whether process ${runner.pid} is still this turn’s runner, so the turn runs on until its background jobs end.`,
      'stop',
      turn,
    );
    return false;
  }
  const jobs = d.proc.jobGroups(runner.pid, m.keep);
  const bootId = d.proc.bootId();
  // A record without this boot’s ID would read as a reboot’s once the ID can be read, and every job as ended (#1606).
  if (!jobs || bootId === null) {
    fail(c, 'internal', 'This host’s processes can’t be listed, so the turn runs on until its background jobs end.', 'stop', turn);
    return false;
  }
  if (jobs.some((j) => !j.groups.length)) return false;
  // Written before the kill: once the CLI is gone, nothing else says which processes were the turn’s jobs.
  mkdirSync(d.p.jobs, { recursive: true, mode: DIR_MODE });
  await writeAtomic(d, d.p.turnJobs(turn), JSON.stringify({ bootId, jobs }));
  // The CLI may have started a turn of its own meanwhile, which a kill would cut off. One that starts in the moment
  // after this look is: it can only be reporting a job’s end, which wakes the agent anyway.
  const still = (await sizeOf(d.p.turn(turn, TURN_FILES.out))) === m.at;
  if (still) await d.brk.stopping?.(turn);
  // Looked at last, with nothing awaited before the kill: Stop may have come since, and it keeps no job.
  if (!still || d.killTimers.has(turn)) {
    await fsp.unlink(d.p.turnJobs(turn)).catch(() => {});
    return false;
  }
  // SIGKILL: on SIGINT the CLI would stop its jobs itself. It had sent its result, so the turn ended well.
  signal(d, runner.pid, 'SIGKILL', turn);
  await fsp
    .writeFile(d.p.turn(turn, TURN_FILES.exit), JSON.stringify({ code: null, signal: 'SIGKILL', at: d.now() }), { mode: FILE_MODE, flag: 'wx' })
    .catch((e) => d.log(`Couldn’t record the end of turn ${turn}: ${e.message}`));
  await sendJobs(d, c, turn);
  return true;
}

/**
 * A turn’s kept jobs, each with the groups of it still there. After a reboot none is. Undefined with no record of any,
 * and null if it can’t be told now: the processes can’t be listed, or this boot’s ID can’t be read.
 * @param {Daemon} d @param {string} turn @returns {Promise<Job[] | null | undefined>}
 */
async function jobsLeft(d, turn) {
  const rec = await readJson(d, d.p.turnJobs(turn));
  if (!Array.isArray(rec?.jobs)) return undefined;
  const boot = d.proc.bootId();
  // An ID that can’t be read now says nothing of a reboot: which jobs run can’t be told (#1606).
  if (boot === null) return null;
  if (rec.bootId !== boot) return rec.jobs.map((/** @type {Job} */ j) => ({ id: j.id, groups: [] }));
  const left = rec.jobs.map((/** @type {Job} */ j) => ({ id: j.id, groups: d.proc.groupsLeft(j.groups) }));
  return left.some((/** @type {any} */ j) => j.groups === null) ? null : left;
}

/** Says which of a turn’s kept jobs still run. @param {Daemon} d @param {Conn} c @param {string} turn */
async function sendJobs(d, c, turn) {
  const left = await jobsLeft(d, turn);
  if (left === undefined) return fail(c, 'no-jobs', `This host has no record of background jobs kept from turn ${turn}.`, 'jobs', turn);
  if (left === null) return fail(c, 'internal', 'This host’s processes can’t be listed, so Postbox can’t tell which background jobs run.', 'jobs', turn);
  await send(c, 'jobs', { turn, jobs: left.map((j) => ({ id: j.id, state: j.groups.length ? 'running' : 'ended' })) });
}

/** @param {Daemon} d @param {Conn} c @param {any} m */
export const jobs = (d, c, m) => sendJobs(d, c, m.turn);

/** Stops one kept job, and says which still run. @param {Daemon} d @param {Conn} c @param {any} m */
export async function stopJob(d, c, m) {
  await stopLeft(d, m.turn, m.job);
  await sendJobs(d, c, m.turn);
}

/**
 * Stops a turn’s kept jobs, or one: SIGINT to its groups, then SIGKILL to what’s left after the grace period. A plain
 * stop for a turn that has already ended so comes here too: the person pressed Stop as it ended.
 * @param {Daemon} d @param {string} turn @param {string} [job]
 */
export async function stopLeft(d, turn, job) {
  if (!(await signalJobs(d, turn, 'SIGINT', job))) return;
  d.timers.setTimeout(() => signalJobs(d, turn, 'SIGKILL', job), d.stopGraceMs);
}

/** Signals what’s left of a turn’s kept jobs, or of one: whether anything was. @param {Daemon} d @param {string} turn @param {NodeJS.Signals} sig @param {string} [id] */
async function signalJobs(d, turn, sig, id) {
  const left = ((await jobsLeft(d, turn)) ?? []).filter((j) => id === undefined || j.id === id);
  return signalLeft(d, turn, left, sig);
}

/** @param {Daemon} d @param {string} turn @param {Job[]} left @param {NodeJS.Signals} sig */
function signalLeft(d, turn, left, sig) {
  const groups = new Set(left.flatMap((j) => j.groups.map((g) => g.pgid)));
  for (const pgid of groups) signal(d, pgid, sig, turn, 'background job group');
  return groups.size > 0;
}

/** The turns with a record of kept jobs. @param {Daemon} d @returns {Promise<string[]>} */
const turnsWithJobs = async (d) => (await fsp.readdir(d.p.jobs).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

/**
 * Every kept job is killed, as Postbox is removed from this host: with the records gone, nothing could find one. If the
 * host’s processes can’t be listed, none is, and it returns the turns whose jobs it can’t tell: their records must stay.
 * @param {Daemon} d @returns {Promise<string[]>}
 */
export async function killJobs(d) {
  const all = [];
  for (const turn of await turnsWithJobs(d)) all.push({ turn, left: await jobsLeft(d, turn) });
  const untold = all.filter((t) => t.left === null).map((t) => t.turn);
  if (!untold.length) for (const t of all) signalLeft(d, t.turn, t.left ?? [], 'SIGKILL');
  return untold;
}

/** Deletes the records older than logRetention whose jobs have all ended. @param {Daemon} d */
export async function tidyJobs(d) {
  for (const turn of await turnsWithJobs(d)) {
    const path = d.p.turnJobs(turn);
    const at = (await fsp.stat(path).catch(() => null))?.mtimeMs;
    if (at === undefined || d.now() - at <= d.settings.logRetention) continue;
    const left = await jobsLeft(d, turn);
    if (left === null || left?.some((j) => j.groups.length)) continue;
    await fsp.unlink(path).catch((e) => d.log(`Couldn’t delete ${path}: ${e.message}`));
  }
}
