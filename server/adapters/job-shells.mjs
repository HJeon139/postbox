// Which of the process groups under a CLI runs which background job (process-group.mjs), so Stop reaches or keeps the
// right one (designs/architecture/background-processes.md, “Keeping a job”).

import { runsCommand, shellCommandOf } from '../../shared/tool-shells.mjs';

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
 * own helper and its MCP servers included. So a last job with one group left is that group’s, of the jobs it’s given.
 * An exact match wins. A replaced shell, whose `-c` ps doesn’t show, matches a job’s last words only when no other
 * replaced shell ends in them and no other lost job’s words match it (designs/architecture/background-processes.md, “Codex”).
 * @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs
 */
export function codexShellsOf(shells, jobs) {
  const r = matched(
    shells.filter((s) => s.leads),
    jobs,
    runsCommand,
  );
  const replaced = r.others.filter((s) => shellCommandOf(s) === null);
  const ends = (/** @type {Proc} */ s, /** @type {string} */ asked) => asked !== '' && (s.command === asked || s.command.endsWith(` ${asked}`));
  const loose = r.found.map((f, i) => (f.shell ? [] : replaced.filter((s) => ends(s, words(jobs[i].command)))));
  r.found.forEach((f, i) => {
    const [shell, ...more] = loose[i];
    if (shell && !more.length && loose.every((l, j) => j === i || !l.includes(shell))) f.shell = shell;
  });
  // A shell whose `-c` ps shows, and that runs no job’s command or last words, is a foreground call, once every lost job
  // has a replaced shell that ends in its words. A lost job with none may be that shell, as ps shows a newline as `\012`.
  const hidden = r.found.some((f, i) => !f.shell && !loose[i].length);
  const foreground = (/** @type {Proc} */ s) => shellCommandOf(s) !== null && !jobs.some((j) => runsCommand(s, j.command) || ends(s, words(j.command)));
  r.others = r.others.filter((s) => !r.found.some((f) => f.shell === s) && (hidden || !foreground(s)));
  const lost = r.found.filter((f) => !f.shell);
  if (lost.length === 1 && r.others.length === 1 && shellCommandOf(r.others[0]) === null) lost[0].shell = r.others.pop() ?? null;
  return r;
}
