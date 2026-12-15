// When a Claude Code turn on a host can end with its background jobs running on (#1614; background-processes.md, “Ending
// the turn at the reply, where live input isn’t proven”). After its result the CLI stays alive until its background work
// ends, and the agent is busy meanwhile. Once everything listed is a shell command, the host is asked to end the CLI and
// keep those jobs (process.mjs, keepJobs), so the turn ends at its reply and the next message starts one. A background
// subagent runs inside the CLI and a Monitor reports only through it, so with either, or with a wakeup or a subagent’s
// own task pending, the turn waits as before: ending the CLI would lose that work.

import { monitorTasks, snapshotOf } from './claude-stdin.mjs';

/** Whether this host’s daemon can keep a turn’s jobs: one from before it could waits, as before. @param {any} remote  ctx.remote */
export const keepsJobs = (remote) => (remote?.welcome ?? remote?.link?.welcome)?.keepsJobs === true;

/**
 * Reads a host turn’s events after the mapper has, and ends the turn once it can. closed: the child closed, so each job
 * it asked to keep, and the host hasn’t answered for, is recorded as kept: the host says later whether it still runs.
 * @param {{ ctx: any, child: any }} o
 * @returns {{ read: (e: any) => void, closed: () => void }}
 */
export function hostJobs({ ctx, child }) {
  const tasks = monitorTasks();
  let listed = /** @type {ReturnType<typeof snapshotOf>} */ (undefined);
  let replied = false;
  let looping = false;
  let asked = false;
  const kept = (/** @type {string} */ id) => ctx.job?.({ id, kept: true, onHost: true });
  child.on('jobs', (/** @type {{ id: string, state: string }[]} */ jobs) => {
    for (const j of jobs)
      if (j.state === 'running') kept(j.id);
      else ctx.job?.({ id: j.id, state: 'done' });
  });
  const ready = () => {
    if (!replied || looping || !listed?.working) return null;
    const shells = new Set(listed.shells.filter((id) => !tasks.monitors.has(id)));
    if (!listed.ids.every((id) => shells.has(id))) return null;
    const jobs = (ctx.runningJobs?.() ?? []).filter((/** @type {any} */ j) => shells.has(j.id));
    // One Postbox has no record of couldn’t be kept by name, or waited on.
    return jobs.length === shells.size ? jobs : null;
  };
  return {
    read(e) {
      if (asked) return;
      tasks.read(e);
      listed = snapshotOf(e) ?? listed;
      if (e?.type === 'command_lifecycle' && e.wakeup_source === 'loop_wakeup') looping = true;
      for (const c of e?.type === 'assistant' ? (e.message?.content ?? []) : []) if (c?.type === 'tool_use' && c.name === 'ScheduleWakeup') looping = true;
      // Anything but a system event after a result means the model is at work again.
      if (e?.type === 'result') replied = e.is_error !== true;
      else if (e?.type !== 'system') replied = false;
      const jobs = ready();
      if (!jobs) return;
      asked = true;
      child.keepJobs(jobs);
    },
    closed() {
      if (asked) for (const j of ctx.runningJobs?.() ?? []) kept(j.id);
    },
  };
}
