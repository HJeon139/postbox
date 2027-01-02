// Which of the process groups under a CLI runs which background job (process-group.mjs), so Stop reaches or keeps the
// right one (designs/architecture/background-processes.md, “Keeping a job”).

import { runsCommand } from '../../shared/tool-shells.mjs';

/**
 * @typedef {import('./process-group.mjs').Proc} Proc
 * @typedef {{ found: { id: string, shell: Proc | null }[], others: Proc[] }} Found
 *   others: the groups no job was found in, one of which may still be a job’s
 */

/** @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs @param {(shell: Proc, command: string) => boolean} runs @returns {Found} */
function matched(shells, jobs, runs) {
  const used = new Set();
  const found = jobs.map((j) => {
    const shell = shells.find((s) => !used.has(s.pgid) && runs(s, j.command)) ?? null;
    if (shell) used.add(shell.pgid);
    return { id: j.id, shell };
  });
  return { found, others: shells.filter((s) => !used.has(s.pgid)) };
}

/** A job’s group is the tool shell that runs its command. @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs */
export const shellsOf = (shells, jobs) => matched(shells, jobs, runsCommand);

/** The last command of a line, which replaces its shell, without its redirections, which ps doesn’t show. @param {string} command */
const words = (command) => (command.split(/;|&&/).at(-1) ?? '').replace(/\s*(?:\d*|&)(?:>>?|<)\s*(?:&\d|\S+)/g, '').trim();

/**
 * Codex’s: its shell is replaced by a simple command, so ps shows what that runs as (recorded with codex-cli 0.179.0:
 * `/bin/sh ./j.sh`, for `./j.sh > job.log 2>&1`). Each command leads a session, and nothing else Codex starts does, its
 * own helper and its MCP servers included. A job none of them runs is found in none, so a Stop of one job signals nothing for it.
 * @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs
 */
export function codexCommandsOf(shells, jobs) {
  const runs = (/** @type {Proc} */ s, /** @type {string} */ command) => {
    const asked = words(command);
    return runsCommand(s, command) || (asked !== '' && (s.command === asked || s.command.endsWith(` ${asked}`)));
  };
  return matched(
    shells.filter((s) => s.leads),
    jobs,
    runs,
  );
}

/**
 * codexCommandsOf, for keeping every job a turn leaves running: given them all, a last job with one group left is that
 * group’s. Never for a Stop of one job, which isn’t told of the others, so the group left may be another’s (#1606).
 * @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs
 */
export function codexShellsOf(shells, jobs) {
  const r = codexCommandsOf(shells, jobs);
  const lost = r.found.filter((f) => !f.shell);
  if (lost.length === 1 && r.others.length === 1) lost[0].shell = r.others.pop() ?? null;
  return r;
}
