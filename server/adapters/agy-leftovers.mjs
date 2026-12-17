// What an Antigravity turn’s commands leave running (#1606). agy runs each command in a process group of its own, led by
// that command’s shell, and reports nothing of a process the command puts in the background: it goes on after the turn,
// with process 1 as its parent. But it keeps its group’s number for as long as it runs. So Postbox’s hook has each
// command’s shell write its number down first (recordGroup, ../remote/host/agy-group.mjs), and as the command ends, what’s
// in that group is a background job Postbox keeps (kept-jobs.mjs): in view, with a Stop, and ended when its agent is
// deleted. A process that leaves its group, as setsid does, isn’t found.

import { mkdtempSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stepId } from '../remote/host/agy-step.mjs';

/** @typedef {import('./process-group.mjs').Proc} Proc */

/**
 * Follows one run’s commands. env: what the hook needs to have their groups written down.
 * @param {any} ctx  the turn’s context @param {{ list: () => Promise<Proc[]> }} o  list: the processes running now
 */
export function commandLeftovers(ctx, { list }) {
  const dir = mkdtempSync(join(tmpdir(), 'postbox-agy-'));
  /** Each command’s text by its step, from the stream. @type {Map<string, string>} */
  const commands = new Map();
  /** Those whose end has been looked at. @type {Set<string>} */
  const seen = new Set();
  let looking = Promise.resolve();

  /** @param {boolean} last  agy has exited, so no shell of its own still works on a command */
  async function look(last) {
    const names = (await readdir(dir).catch(() => [])).filter((n) => !seen.has(n));
    if (!names.length) return;
    const procs = await list();
    for (const name of names) {
      const pgid = Number(await readFile(join(dir, name), 'utf8').catch(() => ''));
      if (!Number.isInteger(pgid) || pgid < 2) continue; // not written whole yet
      const members = procs.filter((p) => p.pgid === pgid);
      if (!last && members.some((p) => p.pid === pgid)) continue; // the command still runs
      seen.add(name);
      if (members.length) keep(name, pgid, members);
    }
  }

  /** @param {string} name @param {number} pgid @param {Proc[]} members */
  function keep(name, pgid, members) {
    const command = commands.get(name) ?? members[0].command;
    const leader = members.find((p) => p.pid === pgid)?.command ?? null;
    ctx.job({ id: `left-${pgid}`, toolUseId: name, label: command, command, state: 'running' });
    ctx.job({ id: `left-${pgid}`, kept: true, left: true, groups: [{ pgid, command: leader }] });
  }

  const next = (/** @type {boolean} */ last) => {
    looking = looking.then(() => look(last)).catch((e) => console.error(`Postbox couldn’t look for what an Antigravity command left running: ${e.message}`));
    return looking;
  };
  return {
    env: { POSTBOX_AGY_GROUPS: dir },
    /** One event of agy’s stream. @param {any} e */
    saw(e) {
      const s = e?.step_update;
      if (s?.tool_name !== 'run_command') return;
      const command = s.tool_info?.parameters?.CommandLine;
      if (typeof command === 'string') commands.set(stepId(s), command);
      if (s.state === 'DONE' || s.state === 'ERROR') void next(false);
    },
    /** agy has exited: the last look, then the folder goes. */
    async over() {
      await next(true);
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    },
  };
}
