// The reports Claude Code owes for background tasks that ended, which hold its stdin open and keep messages out of the
// process (claude-stdin.mjs, claude-live.mjs; designs/architecture/background-processes.md, “A report owed”).

/**
 * A turn’s start: a top-level `system` `init`. One that names a parent tool call would be a subagent’s, which no
 * recording has; it starts no turn of the CLI’s, so it neither opens a turn nor pauses the limit. @param {any} e
 */
export const turnStart = (e) => e?.type === 'system' && e.subtype === 'init' && e.parent_tool_use_id == null;

/** Whether the CLI wrote this line, or began this result’s turn, itself: for a job’s report or a subagent’s hand-back. @param {any} e */
export const byCli = (e) => e?.origin?.kind === 'task-notification' || e?.origin?.kind === 'peer';

/** The CLI’s echo of a line Postbox wrote to it (--replay-user-messages). @param {any} e */
export const isEcho = (e) => e?.type === 'user' && e.isReplay === true && e.parent_tool_use_id == null && !byCli(e);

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
 * reports; one stopped another way it does. A background agent is the exception: the CLI reports it however it stopped,
 * its notification saying who stopped it, so TaskStop pays for none (#2791).
 * Returns what reads each event, telling the task it shows stopped by the agent.
 */
function stoppedByAgent() {
  const asked = new Set();
  const agents = new Set();
  return (/** @type {any} */ e) => {
    for (const c of e?.type === 'assistant' ? (e.message?.content ?? []) : [])
      if (c?.type === 'tool_use' && c.name === 'TaskStop') asked.add(c.input?.task_id ?? c.input?.shell_id);
    const tasks = e?.type === 'system' && e.subtype === 'background_tasks_changed' ? (e.tasks ?? []) : [e];
    for (const t of tasks) if (t?.task_type === 'local_agent') agents.add(t.task_id);
    const stopped = e?.type === 'system' && e.subtype === 'task_notification' && e.status === 'stopped';
    return stopped && asked.has(e.task_id) && !agents.has(e.task_id) ? e.task_id : undefined;
  };
}

/**
 * The message last written to the CLI: whether the next turn is still its own, and whether its result has come. A result
 * of the CLI’s own before that is of a turn it ran ahead of the message, as it does for a job that died with the process
 * before this one (#2787), so the message’s turn is still to come.
 */
function writtenMessage() {
  let next = true;
  let answered = false;
  return {
    wrote: () => {
      next = true;
      answered = false;
    },
    /** Whether the turn that starts now is the message’s. */
    starts: () => {
      const its = next;
      next = false;
      return its;
    },
    /** Whether this event ends a turn that ran ahead of the message. @param {any} e */
    ranAhead(e) {
      if (e?.type !== 'result' || answered) return false;
      answered = !byCli(e);
      next ||= !answered;
      return !answered;
    },
  };
}

/**
 * The background tasks that ended whose report the CLI still owes, and the turns it has open (`init` to `result`).
 * Only a task the CLI backgrounded is counted, for one report: in a turn of its own, whose `init` pays the oldest owed, or
 * inside a turn that runs (reportedInTurn). A /loop wakeup’s turn and a written message’s pay none.
 * Counting too many keeps messages out while other work runs; counting too few can close stdin on a queued report.
 * Returns what reads each event and its snapshot, telling whether what’s owed changed, and the counts.
 */
export function reportsOwed() {
  const backgrounded = new Set();
  const ended = new Set();
  /** @type {Set<string>} in the order they ended */
  const owed = new Set();
  const stopped = stoppedByAgent();
  const message = writtenMessage(); // the process starts on one
  let listed = new Set();
  let open = 0;
  let wakeup = false;
  let ahead = false;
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
    /** Whether a report is owed, or a turn the CLI opened still runs. */
    reporting: () => owed.size > 0 || open > 0,
    /** A message was written: its turn’s init reports nothing (2b). */
    wrote: message.wrote,
    /** Whether the event just read ended a turn that ran ahead of the written message. */
    ranAhead: () => ahead,
    /** @param {any} e @param {{ ids: string[] } | undefined} snapshot */
    read(e, snapshot) {
      const before = owed.size;
      readEnds(e, snapshot);
      owed.delete(stopped(e));
      owed.delete(reportedInTurn(e) ?? '');
      if (e?.type === 'command_lifecycle' && e.state === 'started' && e.wakeup_source === 'loop_wakeup') wakeup = true;
      if (turnStart(e)) {
        const its = message.starts();
        if (!its && !wakeup) owed.delete([...owed][0]);
        wakeup = false;
        open++;
      }
      if (e?.type === 'result' && open > 0) open--;
      // A turn that ran ahead was a report’s, and its init, taken for the message’s, paid nothing: its result pays.
      ahead = message.ranAhead(e);
      if (ahead) owed.delete([...owed][0]);
      return owed.size !== before;
    },
  };
}
