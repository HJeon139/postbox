// What an Antigravity turn’s commands leave running (#1606): what’s still in the process group each command’s shell
// wrote down is a job Postbox keeps (designs/architecture/background-processes.md,
// “What an Antigravity command leaves running”).

import { mkdtempSync } from 'node:fs';
import { readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { groupsShell } from '../remote/host/agy-group.mjs';
import { stepId } from '../remote/host/agy-step.mjs';

/** @typedef {import('./process-group.mjs').Proc} Proc */

/**
 * How the end of a command its turn left running wakes the agent, with Postbox’s hook in place: 'nohup' (JobsWake,
 * guide-hand-off.mjs), or false where its group isn’t written down, for one with no shell, and for a temporary
 * agent, whose jobs end as it leaves.
 * @param {any} persona @param {NodeJS.ProcessEnv} env  agy’s
 */
export const leftoversWake = (persona, env) => (!persona.child && persona.tools?.includes('shell') !== false && groupsShell(env) ? 'nohup' : false);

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
    // Empty when ps failed, as a real list never is: they wait for a later look, not read as commands that left nothing (#1606).
    if (!procs.length) {
      const n = `${names.length} ${names.length === 1 ? 'command' : 'commands'}`;
      if (last) console.error(`Postbox couldn’t list processes as an Antigravity turn ended, so it can’t tell whether ${n} left anything running.`);
      return;
    }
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
