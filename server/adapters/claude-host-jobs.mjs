// When a Claude Code turn on a host can end with its background jobs running on (#1614; background-processes.md, “Ending
// the turn at the reply, where live input isn’t proven”). After its result the CLI stays alive until its background work
// ends, and the agent is busy meanwhile. Once everything listed is a shell command, the host is asked to end the CLI and
// keep those jobs (process.mjs, keepJobs), so the turn ends at its reply and the next message starts one. A background
// subagent runs inside the CLI and a Monitor reports only through it, so with either, or with a wakeup or a subagent’s
// own task pending, the turn waits as before: ending the CLI would lose that work.
//
// What this reads may be old: the link was down, or the turn is read from its start after a restart, and the CLI has
// gone on since. So each request says how far the turn had been read (`at`), the host does nothing if it has written
// more, and the next line decides again.

import { monitorTasks, snapshotOf } from './claude-tasks.mjs';

/** Whether this host’s daemon can keep a turn’s jobs: one from before it could waits, as before. @param {any} remote  ctx.remote */
export const keepsJobs = (remote) => (remote?.welcome ?? remote?.link?.welcome)?.keepsJobs === true;

/** What node:readline splits a line at besides its \n, which the host’s lines are split at. */
const SPLITS = /\r|\u2028|\u2029/;

/**
 * Reads a host turn’s events after the mapper has, and ends the turn once it can.
 * - line: a line of its stdout has been read, whatever it held, and its event if it was one: whether the turn can end is
 *   decided here, as far as that line.
 * - closed: the child closed. A turn this ended before the host’s answer came has its jobs recorded as left running: the
 *   host says later whether each still is. Stop keeps none, whenever it came.
 * @param {{ ctx: any, child: any }} o
 * @returns {{ read: (e: any) => void, line: () => void, closed: () => void }}
 */
export function hostJobs({ ctx, child }) {
  const tasks = monitorTasks();
  let listed = /** @type {ReturnType<typeof snapshotOf>} */ (undefined);
  let replied = false;
  let looping = false;
  let asked = false;
  /** @type {(number | null)[]} where each line not read yet ends, null for a part of one */
  const ends = [];
  const kept = (/** @type {string} */ id) => ctx.job?.({ id, kept: true, onHost: true });
  child.on('applied', (/** @type {{ next: number, text: string }} */ { next, text }) => {
    // A \r just before the line’s own \n is one break with it.
    const whole = text.endsWith('\r') ? text.slice(0, -1) : text;
    if (SPLITS.test(whole)) for (let parts = whole.split(SPLITS).length; parts > 1; parts--) ends.push(null);
    ends.push(next);
  });
  child.on('jobs', (/** @type {{ id: string }[]} */ jobs) => {
    // One that has ended since is recorded the same way, so its end takes the one path that wakes its agent.
    if (!ctx.signal.aborted) for (const j of jobs) kept(j.id);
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
      tasks.read(e);
      listed = snapshotOf(e) ?? listed;
      if (e?.type === 'command_lifecycle' && e.wakeup_source === 'loop_wakeup') looping = true;
      for (const c of e?.type === 'assistant' ? (e.message?.content ?? []) : []) if (c?.type === 'tool_use' && c.name === 'ScheduleWakeup') looping = true;
      // Anything but a system event after a result means the model is at work again, and so does a turn’s init.
      if (e?.type === 'result') replied = e.is_error !== true;
      else if (e?.type !== 'system' || e.subtype === 'init') replied = false;
    },
    line() {
      const at = ends.shift() ?? null;
      const jobs = at === null || ctx.signal.aborted ? null : ready();
      if (!jobs) return;
      asked = true;
      child.keepJobs(jobs, at);
    },
    closed() {
      // SIGKILL is how the host ended it: a turn that ended by itself has reported its jobs, and Stop keeps none.
      if (!asked || ctx.signal.aborted || child.signalCode !== 'SIGKILL') return;
      for (const j of ctx.runningJobs?.() ?? []) kept(j.id);
    },
  };
}
