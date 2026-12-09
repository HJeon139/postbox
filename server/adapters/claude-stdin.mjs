// Claude Code’s stdin, held open (#1975, its reference design’s slice 1, “Stdin held open, no behavior change”): the
// turn’s message goes in as one stream-json user message, and stdin stays open until the CLI’s first `result` with no
// self-paced /loop wakeup pending. From there the CLI is where it was when stdin closed after the prompt: it waits on
// its background tasks under its own limits (an idle ceiling, a Monitor’s timeout), which apply only once stdin is
// closed, then exits. A pending wakeup it doesn’t wait for with stream-json input, so stdin stays open for it. Holding
// stdin past the result, while tasks run, is slice 2’s (#2158), which lands with this: with stream-json input, what the
// CLI does with background work at a close isn’t recorded, and slice 2 holds stdin while the snapshot lists any.
// A fixed-interval /loop (a recurring cron, CronCreate) isn’t covered: the recorded stop says it outlives the stop call,
// and none was recorded. Neither is a CLI that sends no `result` and waits on stdin, which none checked here did.
// Not on a host: the daemon takes the message as a file there, until held-open stdin is proven on a host.

/** What the CLI needs to read stream-json on stdin, and to echo each message it accepts on stdout. */
export const STREAM_INPUT_ARGS = Object.freeze(['--input-format', 'stream-json', '--replay-user-messages']);

/** One stream-json user message with `text`, as a line. @param {string} text */
export function userLine(text) {
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null })}\n`;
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

/**
 * Writes `text` to the CLI’s stdin as one user message, and keeps stdin open. Returns what reads each parsed stdout
 * event, closing stdin at the first result with no /loop wakeup pending. `written` is the write’s callback
 * (prompt-sent.mjs). A wakeup pending at the close ends the loop: with stream-json input the CLI exits instead of
 * waiting for it (2.1.339). While the loop runs, its wakeups come as turns the CLI starts itself.
 * @param {import('node:stream').Writable} stdin @param {string} text @param {((err?: unknown) => void) | undefined} written
 */
export function holdStdin(stdin, text, written) {
  stdin.write(userLine(text), written);
  const pending = loopState();
  return (/** @type {any} */ e) => {
    const looping = pending(e);
    if (e?.type !== 'result' || looping || stdin.writableEnded) return;
    stdin.end();
  };
}

/**
 * Gives the CLI the turn’s message: held open as above, or, on a host, as the whole of stdin, as the daemon takes it.
 * Returns what reads each parsed stdout event.
 * @param {import('node:stream').Writable} stdin @param {string} text @param {((err?: unknown) => void) | undefined} written
 * @param {{ held: boolean }} o
 */
export function promptIn(stdin, text, written, { held }) {
  if (held) return holdStdin(stdin, text, written);
  stdin.end(text, written);
  return () => {};
}
