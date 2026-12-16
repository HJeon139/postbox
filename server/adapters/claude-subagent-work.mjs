// What a Claude Code process’s background subagents are doing, and which were lost with it (#1614; designs/architecture/
// background-processes.md, “The limit on a process held open past its result” and “A process that ends by itself”).
// A subagent runs inside the CLI, so nothing but this stream says whether it works, and when the CLI goes, it goes
// without a word.

import { contentBlocks, isToolBlock } from './claude-content.mjs';
import { monitorTasks, snapshotOf } from './claude-tasks.mjs';

/**
 * The calls background subagents have open: one that runs a command, or waits for the person’s answer, says nothing
 * meanwhile, and is at work all the same.
 */
export function subagentCalls() {
  /** @type {Map<string, string>} each open call, and the call that started its subagent */
  const open = new Map();
  return {
    busy: () => open.size > 0,
    /** Whether an event is a subagent’s. @param {any} e @param {{ working: boolean } | undefined} snapshot */
    read(e, snapshot) {
      if (snapshot && !snapshot.working) open.clear();
      // A subagent that ended in the middle of a call has none.
      if (e?.type === 'system' && e.subtype === 'task_notification') for (const [id, by] of open) if (by === e.tool_use_id) open.delete(id);
      const by = e?.parent_tool_use_id;
      if (by == null) return false;
      for (const b of contentBlocks(e.message?.content))
        if (isToolBlock(b)) open.set(b.id, by);
        else if (b?.type === 'tool_result') open.delete(b.tool_use_id);
      return true;
    },
  };
}

/**
 * A background subagent’s event with no turn running: no mapper reads it, but the calls it shows, and their results, are
 * what its permission prompt is checked against (server/prompt-asker.mjs). @param {any} live  ctx.live @param {any} e
 */
export function callsBetween(live, e) {
  const parent = e?.parent_tool_use_id;
  if (parent == null || (e.type !== 'assistant' && e.type !== 'user')) return;
  for (const b of contentBlocks(e.message?.content))
    if (e.type === 'assistant' && isToolBlock(b)) live.subagentCall?.({ id: b.id, name: b.name, input: b.input, parent });
    else if (e.type === 'user' && b?.type === 'tool_result') live.subagentAnswer?.(b.tool_use_id);
}

/**
 * The background work a process lost: what its last snapshot still listed when it closed, and what the CLI stopped with
 * no word from the agent since. At its own ceiling, with stdin closed, the CLI stops a subagent, sends the result it had
 * held back, and exits 0 (2.1.339). Work that ended any other way has had a turn that reports it, and an agent that
 * stopped a subagent itself goes on after it.
 */
export function lostWork() {
  const tasks = monitorTasks();
  /** @type {Map<string, { name: string, shell: boolean }>} */
  let listed = new Map();
  /** @type {string[]} what the CLI stopped since the agent’s last word */
  let stopped = [];
  const inCli = (/** @type {string} */ id) => Boolean(listed.get(id)) && (!listed.get(id)?.shell || tasks.monitors.has(id));
  return {
    /** @param {any} e */
    read(e) {
      tasks.read(e);
      if (e?.type === 'assistant' && e.parent_tool_use_id == null) stopped = [];
      if (e?.type === 'system' && e.subtype === 'task_notification' && e.status === 'stopped' && inCli(e.task_id))
        stopped.push(listed.get(e.task_id)?.name ?? '');
      if (snapshotOf(e))
        listed = new Map(e.tasks.map((/** @type {any} */ t) => [t?.task_id, { name: String(t?.description ?? ''), shell: t?.task_type === 'local_bash' }]));
    },
    /** What was lost, now that the process has closed: the subagents and Monitors by name, and whether a command was left. */
    lost: () => ({
      names: [...stopped, ...[...listed].filter(([id]) => inCli(id)).map(([, t]) => t.name)],
      commands: [...listed].some(([id]) => !inCli(id)),
    }),
  };
}

/**
 * Tells the runtime what a closed process lost, unless Postbox ended it: a Stop, a shutdown and the limit each tell the
 * agent themselves, or were the person’s. @param {any} ctx  its first turn’s @param {ReturnType<typeof lostWork>} work
 */
export function tellLost(ctx, work) {
  if (ctx.live ? ctx.live.retiring() : ctx.signal.aborted) return;
  const { names, commands } = work.lost();
  // A command left on a host has its end from the host’s own record of it (remote/turns-jobs.mjs).
  const jobs = commands && !ctx.remote;
  if (names.length || jobs) ctx.workLost?.({ names, jobs });
}
