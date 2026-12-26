// The reports Claude Code owes for background tasks that ended, which hold its stdin open and keep messages out of the
// process (claude-stdin.mjs, claude-live.mjs; designs/architecture/background-processes.md, “A report owed”).

/**
 * A turn’s start: a top-level `system` `init`. One that names a parent tool call would be a subagent’s, which no
 * recording has; it starts no turn of the CLI’s, so it neither opens a turn nor pauses the limit. @param {any} e
 */
export const turnStart = (e) => e?.type === 'system' && e.subtype === 'init' && e.parent_tool_use_id == null;

/**
 * The task whose last report this event gives to the turn that runs (#2785), or undefined: a `user` line the CLI replays
 * with an origin of its own. A Monitor’s event is one too, with no status ahead of its text. @param {any} e
 */
function reportedInTurn(e) {
  if (e?.type !== 'user' || e.origin?.kind !== 'task-notification' || e.parent_tool_use_id != null) return undefined;
  const content = e.message?.content;
  const text = typeof content === 'string' ? content : (content?.[0]?.text ?? '');
  const [head] = text.split('<summary>');
  return head.includes('<status>') ? /<task-id>([^<]+)<\/task-id>/.exec(head)?.[1] : undefined;
}

/**
 * The tasks the agent stopped itself with TaskStop (by `task_id`, or `shell_id`, its older name), which the CLI never
 * reports; one stopped another way it does.
 * Returns what reads each event, telling the task it shows stopped by the agent.
 */
function stoppedByAgent() {
  const asked = new Set();
  return (/** @type {any} */ e) => {
    for (const c of e?.type === 'assistant' ? (e.message?.content ?? []) : [])
      if (c?.type === 'tool_use' && c.name === 'TaskStop') asked.add(c.input?.task_id ?? c.input?.shell_id);
    const stopped = e?.type === 'system' && e.subtype === 'task_notification' && e.status === 'stopped';
    return stopped && asked.has(e.task_id) ? e.task_id : undefined;
  };
}

/**
 * The background tasks that ended whose report the CLI still owes, and the turns it has open (`init` to `result`).
 * Only a task the CLI backgrounded is counted, for one report: in a turn of its own, whose `init` pays the oldest owed, or
 * inside a turn that runs (reportedInTurn). The first turn, a /loop wakeup’s and a written message’s pay none.
 * Counting too many keeps messages out while other work runs; counting too few can close stdin on a queued report.
 * Returns what reads each event and its snapshot, telling whether what’s owed changed, and the counts.
 */
export function reportsOwed() {
  const backgrounded = new Set();
  const ended = new Set();
  /** @type {Set<string>} in the order they ended */
  const owed = new Set();
  const stopped = stoppedByAgent();
  let listed = new Set();
  let open = 0;
  let started = false;
  let wakeup = false;
  let written = false;
  const end = (/** @type {unknown} */ id) => {
    if (typeof id !== 'string' || !backgrounded.has(id) || ended.has(id)) return;
    ended.add(id);
    owed.add(id);
  };
  const readEnds = (/** @type {any} */ e, /** @type {{ ids: string[] } | undefined} */ snapshot) => {
    if (e?.type === 'system' && e.subtype === 'task_started' && e.is_backgrounded === true) backgrounded.add(e.task_id);
    if (snapshot) {
      for (const id of snapshot.ids) backgrounded.add(id);
      const now = new Set(snapshot.ids);
      for (const id of listed) if (!now.has(id)) end(id);
      listed = now;
    }
    if (e?.type === 'system' && e.subtype === 'task_notification') end(e.task_id);
  };
  return {
    owed: () => owed.size,
    open: () => open,
    /** A message was written: its turn’s init reports nothing (2b). */
    wrote: () => {
      written = true;
    },
    /** @param {any} e @param {{ ids: string[] } | undefined} snapshot */
    read(e, snapshot) {
      const before = owed.size;
      readEnds(e, snapshot);
      owed.delete(stopped(e));
      owed.delete(reportedInTurn(e) ?? '');
      if (e?.type === 'command_lifecycle' && e.state === 'started' && e.wakeup_source === 'loop_wakeup') wakeup = true;
      if (turnStart(e)) {
        if (started && !wakeup && !written) owed.delete([...owed][0]);
        started = true;
        wakeup = false;
        written = false;
        open++;
      }
      if (e?.type === 'result' && open > 0) open--;
      return owed.size !== before;
    },
  };
}
