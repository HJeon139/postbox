// Claude Code’s stdin, held open (#1975): the turn’s message goes in as one stream-json user message, and stdin stays
// open past the CLI’s `result` while its work runs, until the close rule in
// designs/architecture/background-processes.md, “When a result lists nothing still running”. Only the latest
// `background_tasks_changed` snapshot decides: the other task events can be missed or reordered, and closing early
// killed a subagent’s own background command (2.1.339).
// Not on a host: the daemon takes the message as a file there, until held-open stdin is proven on a host.

import { showsParts } from './attached-pictures.mjs';
import { reportsOwed, turnStart } from './claude-reports-owed.mjs';
import { subagentCalls } from './claude-subagent-work.mjs';
import { monitorTasks, snapshotOf } from './claude-tasks.mjs';

/** What the CLI needs to read stream-json on stdin, and to echo each message it accepts on stdout. */
export const STREAM_INPUT_ARGS = Object.freeze(['--input-format', 'stream-json', '--replay-user-messages']);

/**
 * The input a turn’s CLI reads: stream-json here, and on a host plain text, unless the message carries
 * pictures (attached-pictures.mjs, #2581, #2896), which go as image parts of one stream-json line, the whole of its stdin file.
 * Both the flags and how promptIn writes stdin follow this, so they never disagree, even when a picture’s file is gone
 * by the time it’s read: the line then has the text alone.
 * @param {unknown} remote  the turn’s host turn, or null here @param {any} message
 */
export const streamInput = (remote, message) => !remote || showsParts(message);

/** The flags for that input. @param {unknown} remote @param {any} message */
export const inputArgs = (remote, message) => (streamInput(remote, message) ? STREAM_INPUT_ARGS : []);

/**
 * One stream-json user message with `text`, as a line. `priority: "next"` has the CLI read it at its next tool
 * boundary in a running turn (delivery-routes.md, “The routes chosen”); `"now"`, which interrupts, is never sent.
 * `pictures`: content parts after the text, the person’s pictures and a review’s (attached-pictures.mjs, #2581, #2896).
 * @param {string} text @param {{ priority?: 'next', pictures?: any[] }} [o]
 */
export function userLine(text, { priority, pictures = [] } = {}) {
  const content = [{ type: 'text', text }, ...pictures];
  const line = { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, ...(priority ? { priority } : {}) };
  return `${JSON.stringify(line)}\n`;
}

/**
 * A self-paced /loop the agent runs, as the stream marks it, and whether a wakeup is still pending
 * (designs/architecture/background-processes.md, “Pending `/loop` wakeups”). If a CLI update changes the result’s
 * shape, no wakeup reads as pending and stdin closes at the result, ending the loop where the room can see it.
 */
function loopState() {
  const calls = new Set();
  let looping = false;
  let wakeupTurn = false;
  let scheduled = false;
  const read = (/** @type {any} */ e) => {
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
  /** woke: whether the turn that runs is a wakeup’s. */
  return Object.assign(read, { woke: () => wakeupTurn });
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
 * How long stdin waits, idle with nothing listed, for a report turn the CLI owes before it closes anyway. In every
 * recording the report turn’s `init` is within two lines of the result before it, so this is generous; a report that
 * never comes (background-stopped) costs only this, never the work ceiling, and at a ceiling of 0 too.
 */
export const REPORT_GRACE_MS = 10_000;

/** The longest delay a timer keeps. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Postbox’s copy of the CLI’s limit on a held-open process, which ends the process rather than closing stdin
 * (designs/architecture/background-processes.md, “The limit on a process held open past its result”). The same timer
 * counts the report grace (REPORT_GRACE_MS), whose end closes stdin.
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
 * What holds the process open now, besides job records: the background subagents and waiting ids the last snapshot lists,
 * and a pending /loop wakeup. What a wake names when Postbox ends the process (live-wakes.mjs). working: whether the
 * snapshot lists any work, shells included, which progress steps follow (stallSteps).
 * @param {{ ids: string[], shells: string[], working: boolean }} listed @param {boolean} looping @param {boolean} woke  a wakeup’s turn runs
 */
function holds(listed, looping, woke) {
  const ids = listed.ids.filter((id) => !listed.shells.includes(id));
  return { subagents: listed.ids.length - listed.shells.length, ids, looping, woke, working: listed.working };
}

/**
 * Writes `text` to the CLI’s stdin as one user message, and keeps stdin open by the rule above. Returns what reads each
 * parsed stdout event. `written` is the write’s callback (prompt-sent.mjs). A /loop wakeup pending at the close would
 * end the loop: with stream-json input the CLI exits instead of waiting for it (2.1.339).
 * @param {import('node:stream').Writable} stdin @param {string} text @param {((err?: unknown) => void) | undefined} written
 * @param {{ ceiling?: number, end?: () => unknown, pictures?: any[] }} [o]  the limit (waitCeiling), what ends it there, its pictures
 * @returns {((e: any) => void) & { clear: () => void, holding: () => { subagents: number, ids?: string[], looping: boolean, woke?: boolean, working?: boolean }, wrote: () => void, owed: () => number, reporting: () => boolean }}  clear: stops the count, at the exit; holding: what keeps it open besides jobs; wrote: a message was written in; owed, reporting: as reportsOwed’s
 */
export function holdStdin(stdin, text, written, { ceiling = 0, end = () => {}, pictures = [] } = {}) {
  stdin.write(userLine(text, { pictures }), written);
  const pending = loopState();
  const tasks = monitorTasks();
  const reports = reportsOwed();
  const subagents = subagentCalls();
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
  const waiting = () => idle && !looping;
  let looping = false; // a /loop wakeup is pending
  const read = (/** @type {any} */ e) => {
    if (stdin.writableEnded) return clear();
    looping = pending(e);
    const monitor = tasks.read(e);
    const snapshot = snapshotOf(e);
    const changed = snapshot !== undefined && snapshot.key !== listed.key;
    if (snapshot) listed = snapshot;
    const owedChanged = reports.read(e, snapshot);
    // A subagent at work isn’t idle waiting: the limit counts from its last event, and not while a call of its own runs.
    const worked = subagents.read(e, snapshot);
    if (turnStart(e)) {
      idle = false; // a turn runs: the CLI isn’t waiting
      return clear();
    }
    if (reports.ranAhead()) return; // the message’s turn is still to come
    if (e?.type === 'result')
      idle = reports.open() === 0; // idle once no turn the CLI opened is still running
    else if (!changed && !monitor && !owedChanged && !worked) return;
    // At a result, or once idle when the last thing held for goes with no result to follow (a stopped task’s end, #2785).
    if ((e?.type === 'result' || idle) && !listed.working && !looping && reports.owed() === 0 && reports.open() === 0) {
      clear();
      stdin.end();
      return;
    }
    limit.restart(waiting() && listed.working && !exempt() && !subagents.busy());
    grace.restart(waiting() && !listed.working && reports.owed() > 0);
  };
  const holding = () => holds(listed, looping, pending.woke());
  // A message written into the process (claude-live.mjs, admit): the CLI works on it, so nothing counts as idle.
  const wrote = () => {
    reports.wrote();
    idle = false;
    clear();
  };
  return Object.assign(read, { clear, holding, wrote, owed: () => reports.owed(), reporting: reports.reporting });
}

/**
 * Gives the CLI the turn’s message: held open as above, or, on a host, as the whole of stdin, as the daemon takes it:
 * there as plain text, or as one stream-json line when `stream` (streamInput, which claude-code.mjs’s flags follow).
 * Returns what reads each parsed stdout event. The limit stops once the process exits, so it never signals a group
 * whose id another process may have by then.
 * @param {import('node:child_process').ChildProcess} child @param {string} text
 * @param {((err?: unknown) => void) | undefined} written
 * @param {{ held: boolean, end?: () => unknown, pictures?: any[], stream?: boolean }} o  end: ends the process at the limit (stopTurn with no jobs kept)
 */
export function promptIn(child, text, written, { held, end, pictures = [], stream = pictures.length > 0 }) {
  const stdin = /** @type {import('node:stream').Writable} */ (child.stdin);
  if (!held) {
    stdin.end(stream ? userLine(text, { pictures }) : text, written);
    return Object.assign(() => {}, { clear: () => {}, holding: () => ({ subagents: 0, looping: false }), wrote: () => {}, owed: () => 0 });
  }
  const read = holdStdin(stdin, text, written, { ceiling: waitCeiling(process.env), end, pictures });
  child.once('exit', read.clear);
  return read;
}
