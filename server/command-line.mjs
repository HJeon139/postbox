// A shell command line that goes into another agent’s prompt (#2648, server/agents-running.mjs): whether it only waits,
// and what it runs, with none of its arguments (designs/architecture/child-sessions.md, “What the others are running”).

/**
 * One shell word, its parts run together: quoted (an unclosed quote runs to the end), `${…}`, `$(…)`, backticks, an
 * escape, or a plain character.
 */
const WORD =
  String.raw`(?:'[^']*(?:'|$)|"(?:[^"\\]|\\.)*(?:"|$)|\$\{[^}]*\}|\$\((?:[^()]|\([^()]*\))*\)|` +
  '\x60[^\x60]*\x60' +
  String.raw`|\\.|[^\s\\;&|()"'#$\x60]|\$)+`;
/** `NAME=`, `NAME+=` or `ARR[0]=`. */
const NAME = String.raw`[A-Za-z_]\w*(?:\[[^\]]*\])?\+?=`;
/** An assignment’s value: a word or a `(…)` array. */
const VALUE = String.raw`(?:\([^)]*\)|${WORD})`;

// lint-allow regex: every part is one of the constants above.
const shape = (/** @type {string} */ source, flags = 'g') => new RegExp(source, flags);

/** A leading `cd <folder> &&` or `;`, its folder maybe quoted, or a leading assignment. */
const LEAD = shape(String.raw`^\s*(?:cd\s+${WORD}\s*(?:&&|;)|${NAME}${VALUE}?(?=[\s;&]|$)\s*(?:&&|;)?)\s*`, '');
/** A wrapper that runs the command after it, with its own flags and values: env, timeout, sudo, nice, time, nohup, exec. */
const WRAPPER = shape(
  String.raw`^\s*(?:env(?:\s+(?:-i|-u\s+\S+|${NAME}${VALUE}?))*|timeout(?:\s+(?:--[\w-]+(?:=\S+)?|-[sk]\s+\S+|-\w+))*\s+[\d.]+[smhd]?|sudo(?:\s+(?:-[ugCh]\s+\S+|--[\w-]+(?:=\S+)?|-\w+))*|nice(?:\s+(?:-n\s+-?\d+|-?-?\d+|--adjustment=\S+))*|(?:time|nohup|exec)(?:\s+-p)?)\s+`,
  '',
);
/** `bash -c '…'` or `sh -c "…"`: the command it runs is the quoted one, and what follows is its arguments. */
const SHELL_C = /^\s*(?:ba|z)?sh(?:\s+-[a-z]+)*?\s+-[a-z]*c\s+(["'])(.*?)\1[\s\S]*/;

/** The command with no leading `cd`, assignment or wrapper, and a `bash -c` command for its own. @param {string} command */
function withoutLead(command) {
  let rest = command;
  for (let before = ''; before !== rest; ) {
    before = rest;
    rest = rest.replace(LEAD, '').replace(WRAPPER, '').replace(SHELL_C, '$2');
  }
  return rest;
}

/** A program, by its file name: letters, digits, `.`, `_`, `+` and `-`. */
const PROGRAM = /^[\w.+-]+$/;
/** A subcommand word, as in `npm run check` or `docker compose`: lowercase letters and `-`. */
const SUBCOMMAND = /^[a-z][a-z-]*$/;
/** At most this many after the program: a positional value can pass for one, so fewer show. */
const SUBCOMMANDS = 2;

/**
 * What a command runs: its program’s file name and the subcommand words after it, up to the first word that isn’t one
 * (a flag, a value, a path, a number, a quote) and at most two, then `…` if more follows. A flag’s, path’s or URL’s
 * value never shows; a plain lowercase positional word can, as it reads like a subcommand. A program run by path, such
 * as `./login.sh`, shows its name alone, as its arguments are its own. `npx` shows the package it runs.
 * @param {string} command
 */
export function shortCommand(command) {
  const [first = '', ...rest] = withoutLead(command)
    .split(/\r?\n|\r/)[0]
    .slice(0, 400)
    .trim()
    .split(/\s+/);
  const program = first.split('/').pop() ?? '';
  // npx’s own `-y` and `--yes`, before the package it runs.
  while (program === 'npx' && /^(?:-y|--yes)$/.test(rest[0] ?? '')) rest.shift();
  if (!PROGRAM.test(program)) return '…';
  const words = [program];
  if (!first.includes('/'))
    for (const word of rest.slice(0, SUBCOMMANDS)) {
      if (!SUBCOMMAND.test(word)) break;
      words.push(word);
    }
  return words.length - 1 < rest.length ? `${words.join(' ')} …` : words.join(' ');
}

/** A command chained with another: `;`, `&`, `|` or a new line. */
const CHAINED = /[;&|\n]/;
/** A watch on its own: `watch …`, `gh run watch`, or a runner’s `--watch` that isn’t turned off. */
const WATCH = /^watch\s|^gh\s+run\s+watch\b|\s--watch(?:All)?(?=\s|$)(?!\s+false\b)/;
/** One whole `for`, `while` or `until` loop, and its body. */
const LOOP = /^(?:for|while|until)\b[^\n]*?(?:;|\n)\s*do\s([\s\S]*?)(?:;|\n)\s*done$/;
const SLEEP = /(?:^|[\s;&|(])sleep\s/;
/** Past this length a command is listed: a loop that polls is a line or two. */
const LOOP_MAX = 2000;

/**
 * A command that waits more than it works: one loop whose body sleeps, such as one polling GitHub, the most common long
 * command in the UAT room (#2648), or a watch on its own. Anything chained with either is listed, and so is a sleep
 * outside a loop. A retry loop that sleeps between tries of a test is left out, as it can’t be told from a poll.
 * @param {string} command
 */
export function waits(command) {
  const whole = withoutLead(command).trim().replace(/\s*;$/, '');
  if (whole.length > LOOP_MAX) return false;
  if (!CHAINED.test(whole)) return WATCH.test(whole);
  const body = whole.match(LOOP)?.[1];
  if (body === undefined || /\bdone\b/.test(body)) return false;
  // A sleep inside quotes or a comment isn’t one the loop runs.
  return SLEEP.test(body.replace(/'[^']*'|"(?:[^"\\]|\\.)*"|#[^\n]*/g, ''));
}
