// Background jobs that outlive their turn on this host (#1614; designs/architecture/background-processes.md, “Hosts”).
// Postbox ends a turn whose reply has come while its shell jobs run on: `stop` with the jobs to keep ends the CLI and
// leaves them. Each job’s process groups are recorded first, so whether one still runs can be answered at any time, by
// this daemon or a later one, with nothing to watch and no end to store: `jobs` asks, and `job-stop` stops one.

import { promises as fsp, mkdirSync } from 'node:fs';
import { DIR_MODE, FILE_MODE, TURN_FILES, validateRunnerRecord } from '../../../shared/remote-protocol.mjs';
import { readExit, readJson, sizeOf, writeAtomic } from './daemon-files.mjs';
import { signal } from './daemon-kill.mjs';
import { fail, send } from './daemon-reply.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */
/** @typedef {import('./proc-jobs.mjs').Job} Job */

/**
 * Ends a turn’s CLI after its reply and keeps its jobs, if the turn is still where Postbox saw it (`at`) and each job
 * still runs; otherwise it runs on, and Postbox decides again from what the turn writes next. Whether the turn is over.
 * Asked again, or for a turn that has ended, it signals nothing. One whose jobs can’t be found runs on too: losing a
 * job is worse than waiting for it.
 * @param {Daemon} d @param {Conn} c @param {{ turn: string, keep: { id: string, command: string }[], at: number }} m @returns {Promise<boolean>}
 */
export async function stopKeeping(d, c, { turn, keep, at }) {
  const runner = validateRunnerRecord(await readJson(d.p.turn(turn, TURN_FILES.runner)));
  const live = !(await readExit(d, turn)) && runner.ok && (await d.proc.sameProcess(runner.msg));
  if (live) {
    const jobs = d.proc.jobGroups(runner.msg.pid, keep);
    if (!jobs) {
      fail(c, 'internal', 'This host’s processes can’t be listed, so the turn runs on until its background jobs end.', 'stop', turn);
      return false;
    }
    if (jobs.some((j) => !j.groups.length)) return false;
    // Written before the kill: once the CLI is gone, nothing else says which processes were the turn’s jobs.
    mkdirSync(d.p.jobs, { recursive: true, mode: DIR_MODE });
    await writeAtomic(d, d.p.turnJobs(turn), JSON.stringify({ bootId: d.proc.bootId(), jobs }));
    // Looked at last: the CLI may have started a turn of its own meanwhile, which a kill would cut off.
    if ((await sizeOf(d.p.turn(turn, TURN_FILES.out))) !== at) {
      await fsp.unlink(d.p.turnJobs(turn)).catch(() => {});
      return false;
    }
    await d.brk.stopping?.(turn);
    // SIGKILL at once: on SIGINT the CLI would stop its jobs itself. It had sent its result, so the turn ended well.
    signal(d, runner.msg.pid, 'SIGKILL', turn);
    await fsp
      .writeFile(d.p.turn(turn, TURN_FILES.exit), JSON.stringify({ code: null, signal: 'SIGKILL', at: d.now() }), { mode: FILE_MODE, flag: 'wx' })
      .catch((e) => d.log(`Couldn’t record the end of turn ${turn}: ${e.message}`));
  }
  await sendJobs(d, c, turn);
  return true;
}

/**
 * A turn’s kept jobs, each with the groups of it still there. After a reboot none is. Undefined with no record of any,
 * and null if it can’t be told now.
 * @param {Daemon} d @param {string} turn @returns {Promise<Job[] | null | undefined>}
 */
async function jobsLeft(d, turn) {
  const rec = await readJson(d.p.turnJobs(turn));
  if (!Array.isArray(rec?.jobs)) return undefined;
  if (rec.bootId !== d.proc.bootId()) return rec.jobs.map((/** @type {Job} */ j) => ({ id: j.id, groups: [] }));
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
  const groups = new Set(left.flatMap((j) => j.groups.map((g) => g.pgid)));
  for (const pgid of groups) signal(d, pgid, sig, turn, 'background job group');
  return groups.size > 0;
}

/** The turns with a record of kept jobs. @param {Daemon} d @returns {Promise<string[]>} */
const turnsWithJobs = async (d) => (await fsp.readdir(d.p.jobs).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));

/** Every kept job is killed, as Postbox is removed from this host: with the records gone, nothing could find one. @param {Daemon} d */
export async function killJobs(d) {
  for (const turn of await turnsWithJobs(d)) await signalJobs(d, turn, 'SIGKILL');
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
