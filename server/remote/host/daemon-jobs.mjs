// Background jobs that outlive their turn on this host (#1614; designs/architecture/background-processes.md, “Hosts”).
// Postbox ends a turn whose reply has come while its shell jobs run on: `stop` with the jobs to keep ends the CLI and
// leaves them. Each job’s process groups go in the turn’s folder first, so whether one still runs can be answered at any
// time, by this daemon or a later one, with nothing to watch and no end to store: `jobs` asks, and `job-stop` stops one.

import { promises as fsp } from 'node:fs';
import { FILE_MODE, TURN_FILES, validateRunnerRecord } from '../../../shared/remote-protocol.mjs';
import { readExit, readJson, writeAtomic } from './daemon-files.mjs';
import { signal } from './daemon-kill.mjs';
import { fail, needTurn, send } from './daemon-reply.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */
/** @typedef {import('./proc-jobs.mjs').Job} Job */

/**
 * Ends a turn’s CLI after its reply and keeps its jobs. Whether the turn is over now. Asked again, or for a turn that
 * has ended, it signals nothing. One whose jobs can’t be found runs on: losing a job is worse than waiting for it.
 * @param {Daemon} d @param {Conn} c @param {string} turn @param {{ id: string, command: string }[]} keep @returns {Promise<boolean>}
 */
export async function stopKeeping(d, c, turn, keep) {
  const runner = validateRunnerRecord(await readJson(d.p.turn(turn, TURN_FILES.runner)));
  const live = !(await readExit(d, turn)) && runner.ok && (await d.proc.sameProcess(runner.msg));
  if (live) {
    const jobs = d.proc.jobGroups(runner.msg.pid, keep);
    if (!jobs) {
      fail(c, 'internal', 'This host’s processes can’t be listed, so the turn runs on until its background jobs end.', 'stop', turn);
      return false;
    }
    // Written before the kill: once the CLI is gone, nothing else says which processes were the turn’s jobs.
    await writeAtomic(d, d.p.turn(turn, TURN_FILES.jobs), JSON.stringify({ bootId: d.proc.bootId(), jobs }));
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
 * A turn’s kept jobs, each with the groups of it still there. After a reboot none is. Null if it can’t be told now.
 * @param {Daemon} d @param {string} turn @returns {Promise<Job[] | null>}
 */
async function jobsLeft(d, turn) {
  const rec = await readJson(d.p.turn(turn, TURN_FILES.jobs));
  if (!Array.isArray(rec?.jobs)) return [];
  if (rec.bootId !== d.proc.bootId()) return rec.jobs.map((/** @type {Job} */ j) => ({ id: j.id, groups: [] }));
  const left = rec.jobs.map((/** @type {Job} */ j) => ({ id: j.id, groups: d.proc.groupsLeft(j.groups) }));
  return left.some((/** @type {any} */ j) => j.groups === null) ? null : left;
}

/** Whether any of a turn’s kept jobs runs, or might: its folder stays while one does. @param {Daemon} d @param {string} turn */
export async function keepsRunning(d, turn) {
  const left = await jobsLeft(d, turn);
  return left === null || left.some((j) => j.groups.length > 0);
}

/** Says which of a turn’s kept jobs still run. @param {Daemon} d @param {Conn} c @param {string} turn */
async function sendJobs(d, c, turn) {
  const left = await jobsLeft(d, turn);
  if (!left) return fail(c, 'internal', 'This host’s processes can’t be listed, so Postbox can’t tell which background jobs run.', 'jobs', turn);
  await send(c, 'jobs', { turn, jobs: left.map((j) => ({ id: j.id, state: j.groups.length ? 'running' : 'ended' })) });
}

/** @param {Daemon} d @param {Conn} c @param {any} m */
export async function jobs(d, c, m) {
  if (await needTurn(d, c, m.turn, 'jobs')) await sendJobs(d, c, m.turn);
}

/** Stops one kept job: SIGINT to its groups, then SIGKILL to what’s left after the grace period. @param {Daemon} d @param {Conn} c @param {any} m */
export async function stopJob(d, c, m) {
  if (!(await needTurn(d, c, m.turn, 'job-stop'))) return;
  await signalJobs(d, m.turn, 'SIGINT', m.job);
  d.timers.setTimeout(() => signalJobs(d, m.turn, 'SIGKILL', m.job), d.stopGraceMs);
  await sendJobs(d, c, m.turn);
}

/** Signals what’s left of a turn’s kept jobs, or of one. @param {Daemon} d @param {string} turn @param {NodeJS.Signals} sig @param {string} [id] */
export async function signalJobs(d, turn, sig, id) {
  const left = ((await jobsLeft(d, turn)) ?? []).filter((j) => id === undefined || j.id === id);
  for (const pgid of new Set(left.flatMap((j) => j.groups.map((g) => g.pgid)))) signal(d, pgid, sig, turn, 'background job group');
}
