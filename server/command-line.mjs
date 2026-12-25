// A shell command line that goes into another agent’s prompt (#2648, server/agents-running.mjs): whether it only waits,
// and what it runs, with no flag or value (designs/architecture/child-sessions.md, “What the others are running”).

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
const shape = (/** @type {string} */ source, flags = '') => new RegExp(source, flags);

/** A leading `cd <folder> &&` or `;`, its folder maybe quoted, or a leading assignment with a value. */
const LEAD = shape(String.raw`^\s*(?:cd\s+${WORD}\s*(?:&&|;)|${NAME}${VALUE}(?=[\s;&]|$)\s*(?:&&|;)?)\s*`);

/** The wrappers that run the command after them, each with the flags it’s known by: any other flag isn’t read past. */
const WRAPPERS = {
  env: String.raw`-i|--ignore-environment|-|--|(?:-u|-C)\s+\S+|--(?:unset|chdir)=\S+|${NAME}${VALUE}`,
  timeout: String.raw`--preserve-status|--foreground|-v|--verbose|--|(?:-s|-k|--signal|--kill-after)(?:=|\s+)\S+`,
  sudo: String.raw`-[EHnSkPAb]+|--|(?:-u|-g)\s+\S+|--(?:user|group)=\S+|--preserve-env(?:=\S+)?`,
  nice: String.raw`-n\s*-?\d+|-\d+|--adjustment=-?\d+|--`,
  time: String.raw`-p|-v|--verbose|--portability|-a|--append|-o\s+\S+|--output=\S+|--`,
  nohup: '--',
  exec: String.raw`-c|-l|-a\s+\S+|--`,
};
/** Each wrapper with its known flags, then the program it runs: a word that isn’t a flag or a number. */
const UNWRAP = Object.entries(WRAPPERS).map(([name, flags]) => ({
  name,
  pattern: shape(String.raw`^\s*${name}(?:\s+(?:${flags}))*${name === 'timeout' ? String.raw`\s+[\d.]+[smhd]?` : ''}\s+(?=[A-Za-z_./])`),
}));

/** The command with no leading `cd`, assignment, or wrapper whose flags are all known. @param {string} command */
function withoutLead(command) {
  let rest = command;
  for (let before = ''; before !== rest; ) {
    before = rest;
    rest = rest.replace(LEAD, '');
    for (const { pattern } of UNWRAP) rest = rest.replace(pattern, '');
  }
  return rest;
}

/** `bash -c '…'` or `sh -c "…"` with nothing chained after it: the command it runs is the quoted one. */
const SHELL_C = /^\s*(?:ba|z)?sh(?:\s+-[a-z]+)*?\s+-[a-z]*c\s+(["'])(.*?)\1(?![^\n]*[;&|])/;

/** A program, by its file name: lowercase letters, digits, `.`, `_`, `+` and `-`, as a name with a capital may be a secret. */
const PROGRAM = /^[a-z_.][a-z0-9_.+-]{0,39}$/;
/** The programs known to take subcommands, after which two words show, as in `npm run check` or `docker compose up`. */
const SUBCOMMAND_PROGRAMS = new Set(['npm', 'npx', 'pnpm', 'yarn', 'bun', 'git', 'gh', 'docker', 'cargo', 'go', 'make', 'kubectl']);
/** A subcommand word: lowercase letters and `-`. */
const SUBCOMMAND = /^[a-z][a-z-]{0,29}$/;
/** The programs that run a named script, whose name after `run` may hold `:`, as `test:process` does. */
const SCRIPT_RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun']);
const SCRIPT = /^[a-z][a-z:-]{0,29}$/;

/**
 * What a command runs: its program’s file name, and after a program known to take subcommands up to two subcommand
 * words, then `…` if more follows. No flag or value shows. A positional word after such a program can, when it reads
 * like a subcommand. A program run by path shows its name alone; a wrapper whose flags aren’t all known shows its own.
 * @param {string} command
 */
export function shortCommand(command) {
  const line = withoutLead(command)
    .split(/\r?\n|\r/)[0]
    .slice(0, 400);
  const [first = '', ...rest] = withoutLead(line.replace(SHELL_C, '$2')).trim().split(/\s+/);
  const program = first.split('/').pop() ?? '';
  // npx’s own `-y` and `--yes`, before the package it runs, and a script runner’s `-s` or `--silent` after `run`.
  while (program === 'npx' && /^(?:-y|--yes)$/.test(rest[0] ?? '')) rest.shift();
  const runs = SCRIPT_RUNNERS.has(program) && rest[0] === 'run';
  while (runs && /^(?:-s|--silent)$/.test(rest[1] ?? '')) rest.splice(1, 1);
  if (!PROGRAM.test(program)) return '…';
  const words = [program];
  if (!first.includes('/') && SUBCOMMAND_PROGRAMS.has(program))
    for (const word of rest.slice(0, 2)) {
      if (!(runs ? SCRIPT : SUBCOMMAND).test(word)) break;
      words.push(word);
    }
  return words.length - 1 < rest.length ? `${words.join(' ')} …` : words.join(' ');
}

/** A command chained with another: `;`, `&`, `|` or a new line. */
const CHAINED = /[;&|\n]/;
/** Quoted text and comments, which a command doesn’t run. */
const QUOTED = /'[^']*'|"(?:[^"\\]|\\.)*"|#[^\n]*/g;
/** A watch on its own: `watch …`, `gh run watch`, or a runner’s `--watch` that isn’t turned off. */
const WATCH = /^watch\s|^gh\s+run\s+watch\b|\s--watch(?:All)?(?=\s|$)(?!\s+(?:false|no|0)\b)/i;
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
  let whole = withoutLead(command).trim();
  if (whole.endsWith(';')) whole = whole.slice(0, -1).trimEnd();
  if (whole.length > LOOP_MAX) return false;
  if (!CHAINED.test(whole)) return WATCH.test(whole.replace(QUOTED, '""'));
  const body = whole.match(LOOP)?.[1];
  if (body === undefined || /\bdone\b/.test(body)) return false;
  return SLEEP.test(body.replace(QUOTED, ''));
}
