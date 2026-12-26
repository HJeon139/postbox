// The turns Claude Code owes to report background tasks that ended, which hold its stdin open (claude-stdin.mjs;
// designs/architecture/background-processes.md, “A report owed”).

/**
 * A turn’s start: a top-level `system` `init`. One that names a parent tool call would be a subagent’s, which no
 * recording has; it starts no turn of the CLI’s, so it neither opens a turn nor pauses the limit. @param {any} e
 */
export const turnStart = (e) => e?.type === 'system' && e.subtype === 'init' && e.parent_tool_use_id == null;

/**
 * The turns the CLI still owes to report background tasks that ended, and the turns it has open. When a background
 * task ends, the CLI starts a turn of its own to report it, often after the turn that was running when it ended has
 * sent its result: closing stdin at that result could cut the report off (#2158’s review: monitor, ledger-push,
 * ledger-edits). Only a task the CLI backgrounded is reported: its `task_started` says `is_backgrounded: true`, or a
 * snapshot lists it. A foreground subagent or command also sends `task_notification`, but no turn reports it (denials,
 * permission-subagent, thinking-subagent, the scenariob runs). Each is counted once, when it leaves the snapshot or its
 * `task_notification` comes, whichever is first, so a subagent’s own background task, which no snapshot lists, counts
 * too. Each `init` after the process’s first pays one, except a /loop wakeup’s turn and a written message’s, which report nothing. Turns are
 * open from `init` to `result`; a result can come after the next turn’s init (background-subagent, 47 and 58), so stdin
 * waits for every open turn’s. Replayed against every recording, this never closes stdin before a report turn, with
 * one exception: background-subagent closes at 59, and the turn the CLI runs after it (60–61) is empty (num_turns 0).
 * Where it counts one the CLI never runs (a task the agent stopped itself), REPORT_GRACE_MS bounds the wait.
 * What stays assumed: one report turn per ended backgrounded task, none for a foreground one, and nothing else queued
 * once the count is zero. Counting too many costs the grace, seconds. Counting too few closes stdin with a report
 * queued, and if the CLI doesn’t drain its queue a reply is dropped; that needs an order no recording shows, such as a
 * second Monitor event queued while the first one’s report runs, which pays for a report that hasn’t run.
 * Returns what reads each event and its snapshot, telling whether the count changed, and the counts.
 */
export function reportsOwed() {
  const backgrounded = new Set();
  const ended = new Set();
  let listed = new Set();
  let owed = 0;
  let open = 0;
  let started = false;
  let wakeup = false;
  let written = false;
  const end = (/** @type {unknown} */ id) => {
    if (typeof id !== 'string' || !backgrounded.has(id) || ended.has(id)) return false;
    ended.add(id);
    owed++;
    return true;
  };
  return {
    owed: () => owed,
    open: () => open,
    /** A message was written: its turn’s init reports nothing (2b). */
    wrote: () => {
      written = true;
    },
    /** @param {any} e @param {{ ids: string[] } | undefined} snapshot */
    read(e, snapshot) {
      let changed = false;
      if (e?.type === 'system' && e.subtype === 'task_started' && e.is_backgrounded === true) backgrounded.add(e.task_id);
      if (snapshot) {
        for (const id of snapshot.ids) backgrounded.add(id);
        const now = new Set(snapshot.ids);
        for (const id of listed) if (!now.has(id)) changed = end(id) || changed;
        listed = now;
      }
      if (e?.type === 'system' && e.subtype === 'task_notification') changed = end(e.task_id) || changed;
      if (e?.type === 'command_lifecycle' && e.state === 'started' && e.wakeup_source === 'loop_wakeup') wakeup = true;
      // Every turn after the process’s first is one the CLI started: a report pays one, a /loop wakeup’s doesn’t.
      if (turnStart(e)) {
        if (started && !wakeup && !written && owed > 0) owed--;
        started = true;
        wakeup = false;
        written = false;
        open++;
      }
      if (e?.type === 'result' && open > 0) open--;
      return changed;
    },
  };
}
