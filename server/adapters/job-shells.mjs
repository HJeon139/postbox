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

/** Whether a shell’s command is a job’s last words, or ends in them. @param {Proc} s @param {string} asked */
const ends = (s, asked) => asked !== '' && (s.command === asked || s.command.endsWith(` ${asked}`));

/**
 * The session-leading shells that run each job exactly, then a replaced shell, whose `-c` ps doesn’t show, for a job
 * whose last words it alone ends in, when no other lost job’s words match it (#1606: `sleep 45; true` and
 * `sleep 46; true` both end in `true`). loose: each lost job’s replaced shells that end in its words.
 * @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs
 */
function byWords(shells, jobs) {
  const r = matched(
    shells.filter((s) => s.leads),
    jobs,
    runsCommand,
  );
  const replaced = r.others.filter((s) => shellCommandOf(s) === null);
  const loose = r.found.map((f, i) => (f.shell ? [] : replaced.filter((s) => ends(s, words(jobs[i].command)))));
  r.found.forEach((f, i) => {
    const [shell, ...more] = loose[i];
    if (shell && !more.length && loose.every((l, j) => j === i || !l.includes(shell))) f.shell = shell;
  });
  r.others = r.others.filter((s) => !r.found.some((f) => f.shell === s));
  return { r, loose };
}

/**
 * Codex’s: its shell is replaced by a simple command, so ps shows what that runs as (recorded with codex-cli 0.179.0:
 * `/bin/sh ./j.sh`, for `./j.sh > job.log 2>&1`). Each command leads a session, and nothing else Codex starts does, its
 * own helper and its MCP servers included. An exact match wins, then a job’s last words (byWords), of the jobs it’s
 * given. A job none of them runs is found in none, so a Stop of one job signals nothing for it.
 * @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs
 */
export const codexCommandsOf = (shells, jobs) => byWords(shells, jobs).r;

/**
 * codexCommandsOf, for keeping every job a turn leaves running: given them all, a last job with one replaced shell left
 * is that shell’s. Never for a Stop of one job: the turn’s foreground calls aren’t jobs, so the group left may be one of them (#1606).
 * @param {Proc[]} shells @param {{ id: string, command: string }[]} jobs
 */
export function codexShellsOf(shells, jobs) {
  const { r, loose } = byWords(shells, jobs);
  // A shell whose `-c` ps shows, and that runs no job’s command or last words, is a foreground call, once every lost job
  // has a replaced shell that ends in its words. A lost job with none may be that shell, as ps shows a newline as `\012`.
  const hidden = r.found.some((f, i) => !f.shell && !loose[i].length);
  const foreground = (/** @type {Proc} */ s) => shellCommandOf(s) !== null && !jobs.some((j) => runsCommand(s, j.command) || ends(s, words(j.command)));
  r.others = r.others.filter((s) => hidden || !foreground(s));
  const lost = r.found.filter((f) => !f.shell);
  if (lost.length === 1 && r.others.length === 1 && shellCommandOf(r.others[0]) === null) lost[0].shell = r.others.pop() ?? null;
  return r;
}
