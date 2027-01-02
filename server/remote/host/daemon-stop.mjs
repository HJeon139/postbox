// Stop (#120; designs/architecture/remote-hosts.md, “Postbox and the daemon” and “Stop sends SIGINT”): SIGINT to a
// turn’s process group while runner.json still names a live runner, then, after the grace period, SIGKILL to its
// recorded tool shells’ groups still there and, while the runner still lives, to its group.

import { promises as fsp } from 'node:fs';
import { FILE_MODE, TURN_FILES, validateRunnerRecord } from '../../../shared/remote-protocol.mjs';
import { readExit, readJson } from './daemon-files.mjs';
import { follow } from './daemon-follow.mjs';
import { stopKeeping, stopLeft } from './daemon-jobs.mjs';
import { killShells, recordShells, signal } from './daemon-kill.mjs';
import { needTurn } from './daemon-reply.mjs';

/** @typedef {import('./daemon-constants.mjs').Daemon} Daemon @typedef {import('./daemon-constants.mjs').Conn} Conn */

/**
 * SIGINT to the turn’s process group, only while runner.json still names a live process; otherwise the turn is
 * interrupted, and nothing is signaled (designs/architecture/remote-hosts.md, “Postbox and the daemon”). Claude Code’s
 * tool shells’ groups (proc.mjs, “A turn’s tool shells”) are recorded at SIGINT, and again after the grace period while
 * the runner lives, since the CLI that started them is still their parent. After the grace period each recorded group
 * still there gets SIGKILL whether or not the runner lives, and the turn’s own group only while it does.
 * @param {Daemon} d @param {Conn} c @param {any} m
 */
export async function stop(d, c, m) {
  // Marked first, so a start that comes from now on, on any connection, is refused. One already under way is waited
  // for: it starts nothing if its runner hadn’t launched yet, and its runner is stopped below if it had.
  d.stoppedFirst.add(m.turn);
  while (d.starting.has(m.turn)) await d.starting.get(m.turn);
  if (!(await needTurn(d, c, m.turn, 'stop'))) return;
  // It’s here: a start for it again is turn-exists, as ever.
  d.stoppedFirst.delete(m.turn);
  if (m.keep) {
    // Its reply has come, and its jobs run on (daemon-jobs.mjs).
    return stopKeeping(d, c, m, () => ended(d, c, m.turn));
  }
  await stopTurn(d, m.turn);
  await stopLeft(d, m.turn);
  followQuietly(d, c, m.turn);
}

/** A turn ended with its jobs kept: those reading it hear so now, and so does who asked. @param {Daemon} d @param {Conn} c @param {string} turn */
function ended(d, c, turn) {
  pokeTurn(d, turn);
  followQuietly(d, c, turn);
}

/** The connection hears the turn’s end though it isn’t reading it. @param {Daemon} d @param {Conn} c @param {string} turn */
function followQuietly(d, c, turn) {
  if (!c.follows.has(`${turn}:out`)) follow(d, c, turn, 'out', 0, true);
}
/**
 * Stop without a connection to answer (the cap and `remove` use it too): whether a runner was signaled.
 * @param {Daemon} d @param {string} turn @returns {Promise<boolean>}
 */
export async function stopTurn(d, turn) {
  // First, so a shim call made from here on is refused, as on the laptop (#126).
  await d.brk.stopping?.(turn);
  if (await readExit(d, turn)) return false;
  const rec = validateRunnerRecord(await readJson(d, d.p.turn(turn, TURN_FILES.runner)));
  const same = rec.ok ? await d.proc.sameProcess(rec.msg) : false;
  // Neither signaled nor ended: the scan and the silence ceiling go on judging it (#1606).
  if (rec.ok && same === null) {
    d.log(`Stop for turn ${turn}: can’t tell whether process ${rec.msg.pid} is still its runner, so nothing was signaled and it isn’t ended.`);
    return false;
  }
  if (!rec.ok || !same) {
    d.log(
      `Stop for turn ${turn}: ${rec.ok ? `process ${rec.msg.pid} isn’t its runner any more` : 'no valid runner.json'}, so it’s interrupted; nothing was signaled.`,
    );
    d.dead.add(turn);
    pokeTurn(d, turn);
    return false;
  }
  const pid = rec.msg.pid;
  if (typeof d.silentSince.get(turn)?.killedAt === 'number') {
    // Killed at the silence ceiling already (daemon-kill.mjs’s endHung): the follower ends it, and nothing is sent twice.
    d.log(`Stop for turn ${turn}: its runner (process ${pid}) was killed at the silence ceiling already; nothing more was signaled.`);
    return true;
  }
  recordShells(d, turn, pid);
  signal(d, pid, 'SIGINT', turn);
  if (!d.killTimers.has(turn))
    d.killTimers.set(
      turn,
      d.timers.setTimeout(() => killAfterGrace(d, turn, rec.msg), d.stopGraceMs),
    );
  return true;
}

/**
 * The SIGKILL, once Stop’s grace period is over.
 * @param {Daemon} d @param {string} turn @param {import('../../../shared/remote-protocol.mjs').RunnerRecord} runner
 */
async function killAfterGrace(d, turn, runner) {
  const pid = runner.pid;
  d.killTimers.delete(turn);
  // The harness may have ended on SIGINT and left a shell running, so the recorded shell groups still
  // there are killed either way, as the laptop’s stopTurn does (killShells). Only the turn’s own group waits on
  // runner.json still naming a live runner.
  const same = (await readExit(d, turn)) ? false : await d.proc.sameProcess(runner);
  if (same) recordShells(d, turn, pid);
  await killShells(d, turn);
  // Its group gets SIGKILL, and the turn an end, only while it’s known to be the runner still (#1606).
  if (same === null)
    d.log(`Stop for turn ${turn}: can’t tell whether process ${pid} is still its runner after the grace period, so only its tool shells were signaled.`);
  if (!same) return;
  signal(d, pid, 'SIGKILL', turn);
  // The runner went with its group, so nobody else will say how the harness ended.
  try {
    await fsp.writeFile(d.p.turn(turn, TURN_FILES.exit), JSON.stringify({ code: null, signal: 'SIGKILL', at: d.now() }), { mode: FILE_MODE, flag: 'wx' });
  } catch {}
  pokeTurn(d, turn);
}

/** Wakes every follower of a turn, on every connection. @param {Daemon} d @param {string} turn */
const pokeTurn = (d, turn) => {
  for (const c of d.conns) for (const [k, f] of c.follows) if (k.startsWith(`${turn}:`)) f.poke();
};
