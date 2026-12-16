// Claude Code’s stdin, held open (#1975, its reference design’s first step; designs/architecture/background-processes.md,
// “The first step”): the turn’s message goes in as one stream-json user message, and stdin stays open past the CLI’s
// `result` while its work runs. It closes at the first `result` after which the latest `background_tasks_changed`
// snapshot lists no task and no waiting id (a subagent’s own tasks included), no self-paced /loop wakeup is pending, and
// no report of an ended task is still owed (reportsOwed); at once if none of these ever held. Only the snapshot decides: `task_started` and the rest can be missed or
// reordered, and closing early killed a subagent’s own background command (2.1.339). The turn still ends when the
// process exits, as on `main`, where the CLI waits for its work with stdin closed.
// With stdin open, the CLI’s own idle ceiling never starts, so Postbox keeps the same limit itself, never on top of it
// (“The limit on a process held open past its result”): heldLimit below.
// A fixed-interval /loop (a recurring cron, CronCreate) isn’t covered: the recorded stop says it outlives the stop call,
// and none was recorded. Neither is a CLI that sends no `result` and waits on stdin, which none checked here did.
// Not on a host: the daemon takes the message as a file there, until held-open stdin is proven on a host.

/** What the CLI needs to read stream-json on stdin, and to echo each message it accepts on stdout. */
export const STREAM_INPUT_ARGS = Object.freeze(['--input-format', 'stream-json', '--replay-user-messages']);

/**
 * One stream-json user message with `text`, as a line. `priority: "next"` has the CLI read it at its next tool
 * boundary in a running turn (delivery-routes.md, “The routes chosen”); `"now"`, which interrupts, is never sent.
 * @param {string} text @param {{ priority?: 'next' }} [o]
 */
export function userLine(text, { priority } = {}) {
  const line = { type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, ...(priority ? { priority } : {}) };
  return `${JSON.stringify(line)}\n`;
}

/**
 * A self-paced /loop the agent runs, as the stream marks it (designs/architecture/background-processes.md, “Pending
 * /loop wakeups”; 2.1.339 lists a pending wakeup in no task snapshot). A wakeup is pending only once the result of the
 * agent’s own `ScheduleWakeup` call says it was scheduled (`tool_use_result.scheduledFor` above 0, recorded in
 * loop-held); a call that failed, was denied or scheduled nothing leaves none. A subagent’s call (a result with a
 * `parent_tool_use_id`) doesn’t count. The loop ends at a result that says it stopped, or at the result of a wakeup’s
 * own turn (a `command_lifecycle` start with `wakeup_source: "loop_wakeup"`) that scheduled no new wakeup. Returns what
 * reads each event, and whether a wakeup is still pending once it has. If a CLI update changes the result’s shape, no
 * wakeup reads as pending and stdin closes at the result, ending the loop where the room can see it, rather than holding
 * a turn that blocks the agent’s queue.
 */
function loopState() {
  const calls = new Set();
  let looping = false;
  let wakeupTurn = false;
  let scheduled = false;
  return (/** @type {any} */ e) => {
    if (e?.type === 'command_lifecycle' && e.state === 'started' && e.wakeup_source === 'loop_wakeup') {
      wakeupTurn = true;
      scheduled = false;
    }
    for (const c of e?.type === 'assistant' ? (e.message?.content ?? []) : []) {
      if (c?.type === 'tool_use' && c.name === 'ScheduleWakeup') calls.add(c.id);
    }
    const own = e?.type === 'user' && !e.parent_tool_use_id;
    const blocks = own && Array.isArray(e.message?.content) ? e.message.content : [];
    // The message’s tool_use_result is its one tool_result’s, as the stream mapper reads it: other blocks don’t count.
    const results = blocks.filter((/** @type {any} */ c) => c?.type === 'tool_result');
    for (const c of results.length === 1 ? results : [])
      if (calls.delete(c.tool_use_id) && !c.is_error) {
        const result = e.tool_use_result;
        if (result?.stopped === true) looping = scheduled = false;
        else if (Number(result?.scheduledFor) > 0) looping = scheduled = true;
      }
    if (e?.type === 'result') {
      if (wakeupTurn && !scheduled) looping = false;
      wakeupTurn = false;
    }
    return looping;
  };
}

/** The CLI’s idle ceiling for background work once stdin is closed, by default (headless docs, “Background tasks at exit”). */
const CLI_WAIT_CEILING_MS = 10 * 60 * 1000;

/**
 * The limit on a held-open process, the CLI’s own: CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS from the environment the CLI is
 * given, `0` for none, as the CLI reads it; its default otherwise. @param {Record<string, string | undefined>} env
 */
export function waitCeiling(env) {
  const raw = env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
  const set = raw === undefined || raw.trim() === '' ? Number.NaN : Number(raw);
  if (!(Number.isFinite(set) && set >= 0)) return CLI_WAIT_CEILING_MS;
  // Past what a timer can hold it fires at once (Node clamps it to 1 ms), so it counts as no limit.
  return set > MAX_TIMER_MS ? 0 : set;
}

/**
 * A turn’s start: a top-level `system` `init`. One that names a parent tool call would be a subagent’s, which no
 * recording has; it starts no turn of the CLI’s, so it neither opens a turn nor pauses the limit. @param {any} e
 */
const turnStart = (e) => e?.type === 'system' && e.subtype === 'init' && e.parent_tool_use_id == null;

/**
 * How long stdin waits, idle with nothing listed, for a report turn the CLI owes before it closes anyway. In every
 * recording the report turn’s `init` is within two lines of the result before it, so this is generous; a report that
 * never comes (a task the agent stopped itself, which the CLI doesn’t report: background-stopped) costs only this,
 * never the work ceiling, and at a ceiling of 0 too.
 */
export const REPORT_GRACE_MS = 10_000;

/** The longest delay a timer keeps. */
const MAX_TIMER_MS = 2 ** 31 - 1;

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
function reportsOwed() {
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

/**
 * Postbox’s copy of the CLI’s limit on a held-open process. Like the CLI’s, it counts only idle waiting: after a result,
 * and not while a turn the CLI started itself runs, from its `init` to its `result`. It counts from the last result or
 * snapshot change, so it is never shorter than the CLI’s own wait would be, and runs only while work is listed: never
 * while a shell task is listed (the CLI’s exemption, read wide, since the snapshot doesn’t say whose a command is) or a
 * /loop wakeup is pending, and not at all for `0`. When it runs out, `end` ends the process and what it runs, as the CLI
 * does at its ceiling, rather than closing stdin, which would start the CLI’s own wait on top. The same timer counts the
 * report grace (REPORT_GRACE_MS), whose end closes stdin.
 * @param {number} ceiling @param {() => unknown} end
 */
function heldLimit(ceiling, end) {
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  const clear = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  return {
    clear,
    /** Starts the count again, or stops it. @param {boolean} runs */
    restart(runs) {
      clear();
      if (!runs || ceiling <= 0) return;
      timer = setTimeout(end, ceiling);
      timer.unref?.(); // a CLI that exits on its own isn’t waited on
    },
  };
}

/**
 * Writes `text` to the CLI’s stdin as one user message, and keeps stdin open by the rule above. Returns what reads each
 * parsed stdout event. `written` is the write’s callback (prompt-sent.mjs). A /loop wakeup pending at the close would
 * end the loop: with stream-json input the CLI exits instead of waiting for it (2.1.339).
 * @param {import('node:stream').Writable} stdin @param {string} text @param {((err?: unknown) => void) | undefined} written
 * @param {{ ceiling?: number, end?: () => unknown }} [o]  the limit (waitCeiling) and what ends the process at it
 * @returns {((e: any) => void) & { clear: () => void, holding: () => { subagents: number, looping: boolean }, wrote: () => void, owed: () => number }}  clear: stops the count, once the process has exited; holding: what keeps it open besides jobs; wrote: a message was written in; owed: reports of ended tasks the CLI hasn’t started yet
 */
export function holdStdin(stdin, text, written, { ceiling = 0, end = () => {} } = {}) {
  stdin.write(userLine(text), written);
  const pending = loopState();
  const tasks = monitorTasks();
  const reports = reportsOwed();
  let idle = false; // after a result, until a turn the CLI starts itself
  let listed = { ids: /** @type {string[]} */ ([]), working: false, shells: /** @type {string[]} */ ([]), key: '' };
  // At the limit, a process with work listed ends, as the CLI ends it at its ceiling. One that only owes a report has
  // nothing to end: it waits a short grace of its own for the report turn, then its stdin closes.
  const limit = heldLimit(ceiling, end);
  const grace = heldLimit(REPORT_GRACE_MS, () => stdin.end());
  const clear = () => {
    limit.clear();
    grace.clear();
  };
  const exempt = () => listed.shells.some((id) => !tasks.monitors.has(id));
  const waiting = (/** @type {boolean} */ looping) => idle && !looping;
  let lastLooping = false;
  const read = (/** @type {any} */ e) => {
    if (stdin.writableEnded) return clear();
    const looping = pending(e);
    lastLooping = looping;
    const monitor = tasks.read(e);
    const snapshot = snapshotOf(e);
    const changed = snapshot !== undefined && snapshot.key !== listed.key;
    if (snapshot) listed = snapshot;
    const owedChanged = reports.read(e, snapshot);
    if (turnStart(e)) {
      idle = false; // a turn runs: the CLI isn’t waiting
      return clear();
    }
    if (e?.type === 'result')
      idle = reports.open() === 0; // idle once no turn the CLI opened is still running
    else if (!changed && !monitor && !owedChanged) return;
    if (e?.type === 'result' && !listed.working && !looping && reports.owed() === 0 && reports.open() === 0) {
      clear();
      stdin.end();
      return;
    }
    limit.restart(waiting(looping) && listed.working && !exempt());
    grace.restart(waiting(looping) && !listed.working && reports.owed() > 0);
  };
  // What holds the process open now, besides job records: the background subagents and waiting ids the last snapshot
  // lists, and a pending /loop wakeup. What a wake names when Postbox ends the process (live-wakes.mjs).
  const holding = () => ({ subagents: listed.ids.length - listed.shells.length, looping: lastLooping });
  // A message written into the process (claude-live.mjs, admit): the CLI works on it, so nothing counts as idle.
  const wrote = () => {
    reports.wrote();
    idle = false;
    clear();
  };
  return Object.assign(read, { clear, holding, wrote, owed: () => reports.owed() });
}

/**
 * Gives the CLI the turn’s message: held open as above, or, on a host, as the whole of stdin, as the daemon takes it.
 * Returns what reads each parsed stdout event. The limit stops once the process exits, so it never signals a group
 * whose id another process may have by then.
 * @param {import('node:child_process').ChildProcess} child @param {string} text
 * @param {((err?: unknown) => void) | undefined} written
 * @param {{ held: boolean, end?: () => unknown }} o  end: ends the process at the limit (stopTurn with no jobs kept)
 */
export function promptIn(child, text, written, { held, end }) {
  const stdin = /** @type {import('node:stream').Writable} */ (child.stdin);
  if (!held) {
    stdin.end(text, written);
    return Object.assign(() => {}, { clear: () => {}, holding: () => ({ subagents: 0, looping: false }), wrote: () => {}, owed: () => 0 });
  }
  const read = holdStdin(stdin, text, written, { ceiling: waitCeiling(process.env), end });
  child.once('exit', read.clear);
  return read;
}
