// Claude Code’s stdin, held open (#1975, its reference design’s slice 1, “Stdin held open, no behavior change”): the
// turn’s message goes in as one stream-json user message, and stdin stays open until the CLI’s first `result` with no
// /loop wakeup pending. From there the CLI is where it was when stdin closed after the prompt: it waits on its
// background tasks under its own limits (an idle ceiling, a Monitor’s timeout), which apply only once stdin is closed,
// then exits. A pending wakeup it doesn’t wait for with stream-json input, so stdin stays open for it. Holding stdin past
// the result, while tasks run, is slice 2’s, with a limit of its own: held here, a task that never ends would hold
// the turn until Stop.
// Not on a host: the daemon takes the message as a file there, until held-open stdin is proven on a host.

/** What the CLI needs to read stream-json on stdin, and to echo each message it accepts on stdout. */
export const STREAM_INPUT_ARGS = Object.freeze(['--input-format', 'stream-json', '--replay-user-messages']);

/** One stream-json user message with `text`, as a line. @param {string} text */
export function userLine(text) {
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null })}\n`;
}

/**
 * A /loop the agent runs, as the stream marks it (designs/architecture/background-processes.md, “Pending /loop
 * wakeups”; 2.1.339 lists a pending wakeup in no task snapshot). A ScheduleWakeup call other than `{ stop: true }` starts
 * it. It ends at a ScheduleWakeup `{ stop: true }`, or at the result of a wakeup’s own turn (a `command_lifecycle` start
 * with `wakeup_source: "loop_wakeup"`) that scheduled no new wakeup. Returns what reads each event, and whether a
 * wakeup is still pending once it has.
 */
function loopState() {
  let looping = false;
  let wakeupTurn = false;
  let scheduled = false;
  return (/** @type {any} */ e) => {
    if (e?.type === 'command_lifecycle' && e.state === 'started' && e.wakeup_source === 'loop_wakeup') {
      wakeupTurn = true;
      scheduled = false;
    }
    for (const c of e?.type === 'assistant' ? (e.message?.content ?? []) : [])
      if (c?.type === 'tool_use' && c.name === 'ScheduleWakeup') {
        looping = c.input?.stop !== true;
        scheduled = looping;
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
