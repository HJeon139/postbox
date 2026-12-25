// A shell command line that goes into another agent’s prompt (#2648, server/agents-running.mjs): whether it only waits,
// and a short cut of it with the common shapes of a secret masked. It’s a cut of common shapes, not a scrubber
// (designs/architecture/child-sessions.md, “What the others are running”).

/** A leading `cd <folder> &&` or `;`, its folder maybe quoted. */
const LEAD_CD = /^\s*cd\s+(?:"[^"]*"|'[^']*'|\S+)\s*(?:&&|;)\s*/;
/** A leading `NAME=value`: the value quoted, a `$(…)` or `(…)`, or a word with `\` escapes. */
const LEAD_ASSIGN = /^\s*[A-Za-z_]\w*\+?=(?:'[^']*'|"(?:[^"\\]|\\.)*"|\$?\([^)]*\)|(?:[^\s\\;&|]|\\.)*)\s*/;

/** The command with no leading `cd` or assignment. @param {string} command */
function withoutLead(command) {
  let rest = command;
  for (let before = ''; before !== rest; ) {
    before = rest;
    rest = rest.replace(LEAD_CD, '').replace(LEAD_ASSIGN, '');
  }
  return rest;
}

/** Where a secret commonly sits, and what’s kept before the `…` that replaces it. */
const SECRETS = /** @type {const} */ ([
  // NAME=value anywhere a command can start: `env`, `export`, `sudo`, `docker run -e`, after `&&` or `(`.
  /(^|[\s;&|(])([A-Za-z_]\w*\+?=)(?:'[^']*'|"(?:[^"\\]|\\.)*"|\$?\([^)]*\)|(?:[^\s\\;&|)"'#]|\\.)+)/g,
  // A token-like key with `=`: `--token=x`, `?access_token=x`, `:_authToken=x`.
  /()([\w-]*(?:token|secret|password|passwd|api_?key|auth)[\w-]*=)[^\s&#"']+/gi,
  // A token-like flag and its value: `--token x`, `--password 'x'`.
  /(\s)(--[\w-]*(?:token|secret|password|passwd|api-?key)[\w-]*\s+)(?:'[^']*'|"[^"]*"|[^\s-]\S*)/gi,
  // `curl -u user:password`.
  /(\s)(-u\s*[^\s:]+:)\S+/g,
  // `mysql -pPASSWORD`, written with no space.
  /(\b(?:mysql|mariadb)\w*\b[^;&|\n]*\s)(-p)(?!\s)\S+/g,
  // `Authorization: Bearer x` in a header.
  /()(authorization:\s*(?:(?:bearer|basic|token)\s+)?)[^\s"']+/gi,
  // What’s echoed into `--with-token` or `--password-stdin`.
  /()(\becho\s+)(?:'[^']*'|"[^"]*"|\S+)(?=\s*\|[^\n]*--(?:with-token|password-stdin))/g,
  // A user and password in a URL, `https://user:pass@host`, or a token as its user.
  /()(\/\/)[^\s/@:]*(?::\S*)?(?=@)/g,
]);

/** The command with each common shape of a secret replaced by `…`. @param {string} command */
const masked = (command) => SECRETS.reduce((text, shape) => text.replace(shape, (_, before, kept) => `${before}${kept}…`), command);

/**
 * What a command does, in a line of at most 100 characters: no leading `cd <folder> &&` or `NAME=value`, common shapes
 * of a secret masked, and no backtick, which would end the code span it’s shown in. @param {string} command
 */
export function shortCommand(command) {
  const line = masked(withoutLead(command)).split('\n')[0].replaceAll('\x60', "'").trim();
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
}

/** A command chained with another: `;`, `&`, `|` or a new line. */
const CHAINED = /[;&|\n]/;
/** `watch` run as a command, or a test runner’s `--watch`. */
const WATCH = /(?:^|\s)watch\s|--watch(?:All)?(?=\s|$)/;
/** One whole `for`, `while` or `until` loop, and its body. */
const LOOP = /^(?:for|while|until)\b[\s\S]*?(?:;|\n)\s*do\s([\s\S]*?)(?:;|\n)\s*done$/;
const SLEEP = /(?:^|[\s;&|(])sleep\s/;

/**
 * A command that waits more than it works: one loop whose body sleeps, such as one polling GitHub, the most common long
 * command in the UAT room (#2648), or a watch on its own. Anything chained with either is listed, and so is a sleep
 * outside a loop. A retry loop that sleeps between tries of a test is left out, as it can’t be told from a poll.
 * @param {string} command
 */
export function waits(command) {
  const whole = withoutLead(command).trim();
  if (!CHAINED.test(whole)) return WATCH.test(whole);
  const body = whole.match(LOOP)?.[1];
  return body !== undefined && !/\bdone\b/.test(body) && SLEEP.test(body);
}
