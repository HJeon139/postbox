// A shell command line that goes into another agent’s prompt (#2648, server/agents-running.mjs): whether it only waits,
// and a short cut of it with the common shapes of a secret masked. It’s a cut of common shapes, not a scrubber
// (designs/architecture/child-sessions.md, “What the others are running”).

/** How much of the first line is masked: past the 100 characters shown, so a value that crosses them is whole. */
const WINDOW = 400;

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
/** What names a secret in a key or a flag. */
const KEY = '(?:token|secret|passw(?:or)?d|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|signature|credential)';
/** A flag whose whole name is a short word for a secret. */
const SHORT_FLAG = '(?:pass|pwd|key|auth|otp|bearer|oauth2-bearer)';

// lint-allow regex: every part is one of the constants above.
const shape = (/** @type {string} */ source, flags = 'g') => new RegExp(source, flags);

/** A leading `cd <folder> &&` or `;`, its folder maybe quoted, or a leading assignment. */
const LEAD = shape(String.raw`^\s*(?:cd\s+${WORD}\s*(?:&&|;)|${NAME}${VALUE}?(?=[\s;&]|$)\s*(?:&&|;)?)\s*`, '');

/** The command with no leading `cd` or assignment. @param {string} command */
function withoutLead(command) {
  let rest = command;
  for (let before = ''; before !== rest; ) {
    before = rest;
    rest = rest.replace(LEAD, '');
  }
  return rest;
}

/** Where a secret commonly sits. Each keeps its first group, and what follows it becomes `…`. */
const SECRETS = [
  // `"NAME=value"` inside quotes, as in `docker run -e "DBPASS=v"`.
  shape(String.raw`(["']${NAME})[^"'\n]*`),
  // NAME=value anywhere a command can start: `env`, `export`, `sudo`, `docker run -e`, after `&&` or `(`.
  shape(String.raw`((?:^|[\s;|(]|&&)${NAME})${VALUE}`),
  // A secret-like key with `=`: `--token=v`, `--api-key="v"`, `?access_token=v`, `:_authToken=v`, `"password": "v"`.
  shape(String.raw`((?<![\w.-])[\w.-]*${KEY}[\w.-]*=)${WORD}`, 'gi'),
  shape(String.raw`("[\w.-]*${KEY}[\w.-]*"\s*:\s*)"(?:[^"\\]|\\.)*(?:"|$)`, 'gi'),
  shape(String.raw`([?&](?:key|sig|code|auth)=)[^\s&#"']+`, 'gi'),
  // A secret-like flag and its value: `--token v`, `--password 'v'`, `--pass v`, `--pwd=v`.
  shape(String.raw`(\s--(?:[\w-]*${KEY}[\w-]*|${SHORT_FLAG})(?:\s+|=))(?!--|<)${WORD}`, 'gi'),
  // `password v`, `password: v`, `token: v`: a `.netrc` line, YAML, or a JSON key, escaped or not.
  shape(String.raw`((?<![\w-])(?:(?:password|passwd|token)\s*:\s*|password\s+)(?![:"'\\]))[^\s"']+`, 'gi'),
  shape(String.raw`(\\"[\w.-]*${KEY}[\w.-]*\\"\s*:\s*\\")(?:[^"\\]|\\[^"])*`, 'gi'),
  // `curl -u user:password`, `--user=u:p`, `-su u:p`; not a URL such as `redis-cli -u redis://host`.
  shape(String.raw`(\s(?:-[a-zA-Z]*u|--(?:proxy-)?user)(?:\s+|=)?)(?![^\s:]*:\/\/)(?:'[^']*(?:'|$)|"(?:[^"\\]|\\.)*(?:"|$)|[^\s"']*:[^\s"']*)`),
  // `mysql -pPASSWORD`, written with no space, and the value of `docker login -p` or `sshpass -p`.
  shape(String.raw`(\b(?:mysql|mariadb)\w*\b[^;&|\n]*?\s-p)(?=\S)${WORD}`),
  shape(String.raw`(\b(?:docker\s+login|sshpass|az\s+login)\b[^;&|\n]*?\s-p\s*)${WORD}`),
  shape(String.raw`(\b(?:zip|unzip)\b[^;&|\n]*?\s-P\s*)${WORD}`),
  shape(String.raw`(\b7z\b[^;&|\n]*?\s-p)(?=\S)${WORD}`),
  shape(String.raw`(\bopenssl\b[^;&|\n]*?\s-k\s+)${WORD}`),
  shape(String.raw`(\bhtpasswd\s+-\w*b\w*\s+\S+\s+\S+\s+)${WORD}`),
  shape(String.raw`(\s-U\s+[^\s%]+%)\S+`),
  shape(String.raw`(\bvault\s+login\s+)(?!-)${WORD}`),
  shape(String.raw`(\bgh\s+secret\s+set\b[^;&|\n]*?\s(?:-b|--body)\s+)${WORD}`),
  shape(String.raw`(--from-literal=[^=\s]+=)${WORD}`),
  shape(String.raw`(:_(?:authToken|auth|password)\s+)${WORD}`),
  // `openssl … -pass pass:v`, and `aws configure set <key> v`.
  shape(String.raw`(\spass:)\S+`),
  shape(String.raw`(\baws\s+configure\s+set\s+\S+\s+)${WORD}`),
  // A credential header, whatever its scheme: `Authorization: Bearer v`, `X-API-Key: v`, `Cookie: v`.
  shape(
    String.raw`((?<![\w-])(?:proxy-)?(?:authorization|x-api-key|apikey|api-key|x-auth-token|private-token|cookie)\s*:\s*["']?(?:(?:bearer|basic|token|digest)\s+)?)(?:\\.|[^"'\n])+`,
    'gi',
  ),
  // What’s echoed or written into `--with-token` or `--password-stdin`.
  shape(
    String.raw`(\b(?:echo|printf)(?:\s+-\w+)*(?:\s+(?:'%s[^']*'|"%s[^"]*"))?\s+)${WORD}(?=\s*(?:\|[^\n]*(?:--(?:with-token|password-stdin)|\bsudo\s+-S)|>>?\s*\S*(?:token|secret|pass|netrc|key)))`,
  ),
  shape(String.raw`(--(?:with-token|password-stdin)\s*<<<\s*)${WORD}`),
  // A user and password in a URL, `https://user:pass@host`, or a token as its user.
  shape(String.raw`(\/\/)[^\s/@:]*(?::\S*)?(?=@)`),
  // A private key, and a long run of mixed letters and digits that reads as a key.
  shape(String.raw`(-----BEGIN [A-Z ]*PRIVATE KEY-----)[\s\S]*`),
  shape(String.raw`()(?<![\w+/-])(?=[\w+-]*\d)(?=[\w+-]*[a-z])(?=[\w+-]*[A-Z])[\w+-]{32,}={0,2}`),
  // A token known by its prefix: AWS, GitHub, OpenAI-style, Slack, and a JWT.
  shape(String.raw`()\b(?:AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|sk-[\w-]{20,}|xox[abprs]-[\w-]{10,}|eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*)`),
];

/** The text with each common shape of a secret replaced by `…`. @param {string} text */
const masked = (text) => SECRETS.reduce((t, secret) => t.replace(secret, (_, kept) => `${kept}…`), text);

/**
 * What a command does, in a line of at most 100 characters: no leading `cd <folder> &&` or `NAME=value`, common shapes
 * of a secret masked, and no backtick, which would end the code span it’s shown in. @param {string} command
 */
export function shortCommand(command) {
  const line = masked(
    withoutLead(command)
      .split(/\r?\n|\r/)[0]
      .slice(0, WINDOW),
  )
    .replaceAll('\x60', "'")
    .trim();
  return line.length > 100 ? `${line.slice(0, 99)}…` : line;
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
