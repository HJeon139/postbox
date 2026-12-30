// Which of the runner’s own variables a run’s Postbox and its agents get: a list of what a run needs, so a credential
// nobody thought to name stays out (designs/architecture/security-boundaries.md, “What a UAT run’s agents inherit”).

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { NO_TOKEN } from './git-remote.mjs';

export const PASSED = new Set([
  // The shell and its locale. HOME is the person’s: each harness reads its sign-in there.
  ...['HOME', 'LOGNAME', 'USER', 'USERNAME', 'SHELL', 'PATH', 'TERM', 'COLORTERM', 'LANG', 'LANGUAGE', 'TZ', 'TMPDIR', 'TMP', 'TEMP'],
  ...['XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME'],
  // The way to the network, where this computer needs one.
  ...['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'no_proxy'],
  ...['NODE_EXTRA_CA_CERTS', 'NODE_USE_SYSTEM_CA', 'SSL_CERT_FILE', 'SSL_CERT_DIR'],
  // Each harness’s folder, and its own sign-in where the person gives it one by variable: it can’t run without it.
  ...['CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS'],
  ...['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL'],
  ...['CODEX_HOME', 'CODEX_API_KEY', 'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'KIRO_HOME', 'KIRO_API_KEY', 'GEMINI_API_KEY'],
]);
const PASSED_KINDS = /^(?:LC_|POSTBOX_)/;
/** What `- github: real` hands over as well: gh’s, git’s and ssh’s variables. */
const GITHUB = /^(?:GH|GITHUB|GIT|SSH)_/;
/** A name that says it holds a credential, or the way to one: not one that counts tokens or names a tokenizer. */
const CREDENTIAL = /TOKEN(?!S|I|_LIMIT)|SECRET|PASSW(?:OR)?D|PASSPHRASE|CREDENTIAL|API_?KEY|ACCESS_KEY|PRIVATE_KEY|AUTH_SOCK|_PAT$/i;

/** Prints the name of each variable that holds something but the run’s own token, then that it’s done. */
const LIST = `for (const [k, v] of Object.entries(process.env)) if (v && v !== "${NO_TOKEN}") console.log("holds " + k); console.log("holds-listed")`;

/** @typedef {{ github?: string, onHosts?: boolean }} Guarded  what of a scenario decides its guard */

/** Whether a run gets this variable of the runner’s. @param {Guarded} scenario @param {string} name */
const passes = (scenario, name) => PASSED.has(name) || (PASSED_KINDS.test(name) && !CREDENTIAL.test(name)) || (scenario.github === 'real' && GITHUB.test(name));

/**
 * The variables of `from` a run gets. A run with a host keeps the ssh agent, which Postbox’s own ssh to the host needs.
 * @param {Guarded} scenario @param {Record<string, string|undefined>} from  the runner’s environment
 */
export const passedEnv = (scenario, from) =>
  Object.fromEntries(Object.entries(from).filter(([name]) => passes(scenario, name) || (scenario.onHosts && name === 'SSH_AUTH_SOCK')));

/** Whether a switch of Claude Code’s is on, as code.claude.com/docs/en/env-vars says it reads one. @param {unknown} value */
const on = (value) => /^(?:1|true|yes|on)$/i.test(String(value ?? ''));

/**
 * The credentials the person’s Claude Code settings give every Claude Code agent (their `env`), by name, but those
 * on the list, and a cloud provider’s while its switch is on. Throws on a file that can’t be read as settings.
 * @param {Guarded} scenario @param {Record<string, string|undefined>} env @returns {string[]}
 */
function inSettings(scenario, env) {
  const file = join(env.CLAUDE_CONFIG_DIR || join(env.HOME ?? '', '.claude'), 'settings.json');
  if (!existsSync(file)) return [];
  let set;
  try {
    if (!statSync(file).isFile()) throw new Error('not a file'); // reading a named pipe would wait for a writer
    set = JSON.parse(readFileSync(file, 'utf8')).env ?? {};
  } catch {
    throw new Error(
      `${file} couldn’t be read as JSON, so nothing says which credentials it gives the agents, and the run stops before any agent turn. Fix the file and run again.`,
    );
  }
  const signIn = (/** @type {string} */ name) =>
    (on(set.CLAUDE_CODE_USE_BEDROCK) && /^AWS_/.test(name)) ||
    (on(set.CLAUDE_CODE_USE_VERTEX) && /^GOOGLE_/.test(name)) ||
    (on(set.CLAUDE_CODE_USE_FOUNDRY) && /^ANTHROPIC_FOUNDRY_/.test(name));
  return Object.keys(set).filter((name) => set[name] && CREDENTIAL.test(name) && !passes(scenario, name) && !signIn(name));
}

/**
 * Throws when an agent’s shell here holds a credential the run withholds, as one the person’s login profile exports
 * would, or when Claude Code’s settings give its agents one: only names are kept or said, never a value.
 * @param {Guarded} scenario @param {Record<string, string|undefined>} env  what the run’s agents get @param {string} workspace
 */
export function preflightCredentials(scenario, env, workspace) {
  // As Claude Code does, the shell reads the run’s env file after the profile, in a run that has one. Node by its full
  // path, since the profile sets PATH.
  const script = `[ -n "$CLAUDE_ENV_FILE" ] && . "$CLAUDE_ENV_FILE"; '${process.execPath.replaceAll("'", "'\\''")}' -e '${LIST}'`;
  const out = spawnSync(env.SHELL || '/bin/sh', ['-lic', script], { env, cwd: workspace, encoding: 'utf8', timeout: 20_000 }).stdout ?? '';
  if (!/^holds-listed$/m.test(out)) throw new Error('The agent’s shell didn’t say which variables it has, so the run stops before any agent turn.');
  const held = [...out.matchAll(/^holds (\w+)$/gm)].map(([, name]) => name).filter((name) => CREDENTIAL.test(name) && !passes(scenario, name));
  if (held.length)
    throw new Error(
      `The agent’s shell has ${held.sort().join(', ')}, which a run keeps from its agents, so the run stops before any agent turn. Your login profile sets ${held.length === 1 ? 'it' : 'them'}: skip that there when POSTBOX_RUN_CLOCK is set, which only a run’s shells have.`,
    );
  const set = inSettings(scenario, env);
  if (set.length)
    throw new Error(
      `Your Claude Code settings give every agent ${set.sort().join(', ')}, which a run keeps from its agents, so the run stops before any agent turn. Take ${set.length === 1 ? 'it' : 'them'} out of the settings’ env while the run goes on.`,
    );
}
