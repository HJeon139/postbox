// What a Claude Code tool shell runs, read from its command line, to find a background job’s own process (#164). In
// shared/, as the host’s daemon (server/remote/host/) finds a job the same way as Postbox does on this computer.

/**
 * What a tool shell runs, or null for a process that isn’t one. Claude Code wraps a Bash call as `$SHELL -c '… eval
 * <command quoted> < /dev/null && pwd -P >| …'`, quoting a ' inside it as '"'"' (recorded in the pull request for #126);
 * '\'' is the other usual form.
 * @param {string} line  the shell’s command line, as ps shows it
 */
export function evalOf(line) {
  const m = /\beval '((?:[^']|'"'"'|'\\'')*)'/.exec(String(line ?? ''));
  // In one pass, as the match read it: undoing one style, then the other, would turn the command '\'' into '.
  return m ? m[1].replace(/'"'"'|'\\''/g, "'") : null;
}

/** A command as it runs: without the leading `cd <dir> &&` that Claude Code applies itself (#164), and its whitespace. */
const bare = (command) => {
  let c = String(command ?? '').trim();
  for (let m; (m = /^cd\s+(?:'[^']*'|"[^"]*"|\S+)\s*&&\s*/.exec(c)); ) c = c.slice(m[0].length);
  return c.replace(/\s+/g, ' ');
};

/**
 * Whether a tool shell runs this command: what it evals, or its `-c` argument, is the command, give or take a leading `cd <dir> &&` and
 * whitespace. No looser: a job that matches no shell is kept with all of them, but one that matches the wrong shell
 * leaves its own to be killed as a foreground call.
 * @param {{ command: string }} shell @param {string} command
 */
export function runsCommand(shell, command) {
  const ran = evalOf(shell.command) ?? /^(?:\S*\/)?(?:ba|z|da|k)?sh -l?c ([\s\S]+)$/.exec(shell.command)?.[1] ?? null; // Codex’s: `/bin/zsh -lc <command>`
  const want = bare(command);
  return ran !== null && want !== '' && bare(ran) === want;
}
