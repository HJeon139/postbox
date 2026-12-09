// Claude Code’s stdin, held open (#1975, its reference design’s slice 1, “Stdin held open, no behavior change”): the
// turn’s message goes in as one stream-json user message, and stdin stays open until the CLI’s first `result`. From
// there the CLI is where it was when stdin closed after the prompt: it waits on its background tasks under its own
// limits (an idle ceiling, a Monitor’s timeout), which apply only once stdin is closed, then exits. Holding stdin past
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
 * Writes `text` to the CLI’s stdin as one user message, and keeps stdin open. Returns what reads each parsed stdout
 * event, closing stdin at the first result. `written` is the write’s callback (prompt-sent.mjs).
 * @param {import('node:stream').Writable} stdin @param {string} text @param {((err?: unknown) => void) | undefined} written
 */
export function holdStdin(stdin, text, written) {
  stdin.write(userLine(text), written);
  return (/** @type {any} */ e) => {
    if (e?.type !== 'result' || stdin.writableEnded) return;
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
