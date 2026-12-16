// What Claude Code’s stream says of its background tasks: the latest snapshot of them, and which are Monitors. Moved from
// claude-stdin.mjs, for what else reads them (claude-host-jobs.mjs, claude-subagent-work.mjs).

/**
 * What the latest `background_tasks_changed` snapshot lists: whether any work runs, its shell tasks’ ids (which the CLI
 * exempts from its ceiling), and its key, to tell a change. Undefined for any other event.
 * @param {any} e @returns {{ ids: string[], working: boolean, shells: string[], key: string } | undefined}
 */
export function snapshotOf(e) {
  if (e?.type !== 'system' || e.subtype !== 'background_tasks_changed' || !Array.isArray(e.tasks)) return undefined;
  const waiting = Array.isArray(e.waiting_task_ids) ? e.waiting_task_ids : [];
  return {
    ids: [...e.tasks.map((/** @type {any} */ t) => t?.task_id), ...waiting],
    working: e.tasks.length > 0 || waiting.length > 0,
    shells: e.tasks.filter((/** @type {any} */ t) => t?.task_type === 'local_bash').map((/** @type {any} */ t) => t?.task_id),
    key: JSON.stringify([e.tasks.map((/** @type {any} */ t) => t?.task_id), waiting]),
  };
}

/**
 * The tasks that are Monitors. A snapshot lists a Monitor as `local_bash`, like a shell command, but the CLI times a
 * Monitor out by itself and doesn’t exempt it: its `task_started` names the tool call that started it, and that call’s
 * name says Monitor. This exemption reads it, where a missed event leaves the task exempt, which never ends work sooner
 * than the CLI would; and so does a host turn’s end (claude-host-jobs.mjs). Returns what reads each event, and the set.
 */
export function monitorTasks() {
  const monitors = new Set();
  const calls = new Map();
  return {
    monitors,
    /** Whether this event made a task a Monitor. @param {any} e */
    read(e) {
      for (const c of e?.type === 'assistant' ? (e.message?.content ?? []) : []) if (c?.type === 'tool_use') calls.set(c.id, c.name);
      if (e?.type !== 'system' || e.subtype !== 'task_started' || calls.get(e.tool_use_id) !== 'Monitor') return false;
      monitors.add(e.task_id);
      return true;
    },
  };
}
