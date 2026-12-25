// A shell command line that goes into another agent’s prompt (#2648, server/agents-running.mjs): whether it only waits,
// and a short cut of it.

/**
 * What a command does, in a line of at most 100 characters: no leading `cd <folder> &&` or `NAME=value`, which can
 * hold a token, no password in a URL, and no backtick, which would end the code span it’s shown in. @param {string} command
 */
export function shortCommand(command) {
  const line = command
    .replace(/^\s*(?:(?:cd\s+\S+\s*(?:&&|;)|[A-Za-z_]\w*=(?:'[^']*'|"[^"]*"|\S*))\s*)+/, '')
    .split('\n')[0]
    .replace(/(\/\/)[^\s/@]+@/g, '$1…@')
    .replaceAll('\x60', "'")
    .trim();
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

/** `watch` or `sleep` run as a command (at the start, or after a space, `;`, `&`, `|` or `(`), or `--watch`. */
const WATCH = /(?:^|[\s;&|(])watch\s|--watch\b/;
const SLEEP = /(?:^|[\s;&|(])sleep\s/;
/** What follows a loop’s `do`. */
const LOOP_BODY = /(?:^|[\s;&|(])(?:for|while|until)\s[\s\S]*?[\s;]do\s([\s\S]*)/;

/**
 * A command that waits more than it works: a loop whose body sleeps, such as one polling GitHub, the most common long
 * command in the UAT room (#2648), or a watch. A sleep outside a loop, as in `npm run check && sleep 1`, doesn’t make one.
 * @param {string} command
 */
export function waits(command) {
  if (WATCH.test(command)) return true;
  const body = command.match(LOOP_BODY)?.[1];
  return body !== undefined && SLEEP.test(body);
}
