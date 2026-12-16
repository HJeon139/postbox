// The process groups of a turn’s background jobs on this host (#1614): which they are while the turn’s CLI still runs,
// and whether one is still there later. Claude Code runs each Bash call in a session of its own, led by a shell, and
// that shell may put what it runs in a group of its own again (recorded on Linux with claude 2.1.339: the shell leads
// one group and `bash job.sh` another). So a job is its tool shell’s group and every group under it.

import { readFileSync } from 'node:fs';
import { runsCommand } from '../../../shared/tool-shells.mjs';
import { listProcesses, runProgram, toolGroups, zombie } from './proc.mjs';

/** @typedef {import('./proc.mjs').ProcEntry} ProcEntry */
/** @typedef {{ pgid: number, startTime: number }} JobGroup  a group and when its leader started */
/** @typedef {{ id: string, groups: JobGroup[] }} Job */

/** A process’s command line, or '' if it can’t be read. @param {number} pid @returns {string} */
export function commandLine(pid, { readFile = readFileSync, run = runProgram, platform = process.platform } = {}) {
  try {
    if (platform === 'darwin') return run('/bin/ps', ['-ww', '-o', 'command=', '-p', String(pid)]).trim();
    return readFile(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim();
  } catch {
    return '';
  }
}

/**
 * Each job’s groups under a turn’s group, found while the CLI that started them still runs: the tool shell that runs
 * its command, and every group under that shell. One whose shell can’t be told apart has every shell that no other job
 * matched, so it’s never lost (as stopTurn keeps it on this computer, #164). One with no shell left has none: it ended.
 * Null if this host’s processes can’t be listed.
 * @param {number} pgid  the turn’s group, the runner’s PID @param {{ id: string, command: string }[]} jobs
 * @param {{ list?: () => ProcEntry[] | null, command?: (pid: number) => string }} [o] @returns {Job[] | null}
 */
export function jobGroups(pgid, jobs, { list = listProcesses, command = commandLine } = {}) {
  const procs = list();
  const found = procs && toolGroups(pgid, { list: () => procs });
  if (!procs || !found) return null;
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const above = (/** @type {number} */ id) => byPid.get(byPid.get(id)?.ppid ?? 0)?.pgid ?? 0;
  const shellOf = (/** @type {number} */ id) => {
    let at = id;
    while (above(at) !== pgid) at = above(at);
    return at;
  };
  /** @type {Map<number, JobGroup[]>} each tool shell’s group, and those under it */
  const under = new Map();
  for (const g of found) {
    const shell = shellOf(g.pgid);
    under.set(shell, [...(under.get(shell) ?? []), { pgid: g.pgid, startTime: byPid.get(g.pgid)?.startTime ?? 0 }]);
  }
  const free = new Map([...under.keys()].map((shell) => [shell, command(shell)]));
  const matched = jobs.map((j) => {
    const shell = [...free].find(([, line]) => runsCommand({ command: line }, j.command))?.[0];
    if (shell !== undefined) free.delete(shell);
    return { id: j.id, shell };
  });
  const rest = [...free.keys()].flatMap((shell) => under.get(shell) ?? []);
  return matched.map(({ id, shell }) => ({ id, groups: shell === undefined ? rest : (under.get(shell) ?? []) }));
}

/**
 * Of a job’s groups, those still its own: something in them runs, and the leader, if it’s still there, started when it
 * did. A group can’t lose its id while anything is in it; once it’s empty, the id can go to another. Null if this
 * host’s processes can’t be listed.
 * @param {JobGroup[]} groups @param {{ list?: () => ProcEntry[] | null, dead?: (pid: number) => boolean }} [o]
 * @returns {JobGroup[] | null}
 */
export function groupsLeft(groups, { list = listProcesses, dead = zombie } = {}) {
  if (!groups.length) return [];
  const procs = list();
  if (!procs) return null;
  return groups.filter((g) => {
    const members = procs.filter((p) => p.pgid === g.pgid);
    const leader = members.find((p) => p.pid === g.pgid);
    return (!leader || leader.startTime === g.startTime) && members.some((p) => !dead(p.pid));
  });
}
