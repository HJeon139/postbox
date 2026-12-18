// Which account a harness is signed in to, as a keyed fingerprint (#2484; designs/architecture/adapters.md, “Quota:
// each backend’s usage, in the composer”), so a host signed in to the same account as this computer shares its quota
// bar. Each harness names its account in its own way, and both read here run no model:
// - Claude Code’s `claude auth status --json` gives the account’s email and organization id (2.1.339).
// - Codex’s app-server answers `account/read` with the ChatGPT account’s email and workspace (0.179.0), about a second
//   after it starts; signed in with an API key, it names no account.
// Antigravity’s quota is read on this computer alone, and Kiro reports none, so neither is read.
//
// What names the account never leaves this module: only an HMAC-SHA256 of it does, keyed by a random value Postbox
// makes for each run and sends with its ask, so the value means nothing outside that run, and two runs’ values can’t
// be matched. The server keeps it in memory to compare (server/quota-accounts.mjs), never in the state, the page or
// the logs. Here, so a host’s daemon reads its own the same way (install-bundle.mjs).

import { createHmac } from 'node:crypto';
import { stopProbe } from './probe-stop.mjs';

export { ACCOUNT_RE } from '../../../shared/remote-protocol-accounts.mjs';

/** How long a read may take; Codex’s app-server answers in about a second. */
export const ACCOUNT_MS = 15_000;
/** How much of a harness’s output is read; the answers are a few hundred bytes. */
const OUTPUT_CHARS = 64 * 1024;

/**
 * A fingerprint of a harness’s account: HMAC-SHA256, keyed by the run’s salt, of the harness and what names the
 * account. Null when the harness named none. @param {string} harness @param {unknown[]} parts @param {string} salt
 */
export function fingerprint(harness, parts, salt) {
  if (typeof parts[0] !== 'string' || !parts[0]) return null;
  const named = parts.map((p) => (typeof p === 'string' ? p : ''));
  return createHmac('sha256', salt)
    .update(JSON.stringify([harness, ...named]))
    .digest('hex');
}

/** Claude Code’s answer: its email and organization, when it says it’s signed in. @param {string} out @param {string} salt */
export function claudeAccount(out, salt) {
  const o = jsonOf(out);
  return o?.loggedIn === true ? fingerprint('claude-code', [o.email, o.orgId], salt) : null;
}

/** Codex’s `account/read` result: a ChatGPT account’s email and workspace; an API key names none. @param {any} result @param {string} salt */
export function codexAccount(result, salt) {
  const a = result?.account;
  return a?.type === 'chatgpt' ? fingerprint('codex', [a.email, a.workspaceName], salt) : null;
}

/** What Codex’s app-server is asked: to start, then which account it’s signed in to, without refreshing its sign-in. */
const CODEX_ASKS = [
  { id: 1, method: 'initialize', params: { clientInfo: { name: 'postbox', title: 'Postbox', version: '0.2.0' } } },
  { method: 'initialized' },
  { id: 2, method: 'account/read', params: { refreshToken: false } },
]
  .map((m) => `${JSON.stringify(m)}\n`)
  .join('');

/**
 * How each harness is asked, by the adapter’s name: its arguments, what it’s sent on stdin, and how its output reads.
 * Codex’s answer is one line among its notices; it’s stopped once it has given it.
 * @type {Record<string, { args: string[], stdin: string | null, read: (out: string, salt: string) => { done: boolean, account: string | null } }>}
 */
export const ACCOUNT_COMMANDS = {
  'claude-code': { args: ['auth', 'status', '--json'], stdin: null, read: (out, salt) => ({ done: false, account: claudeAccount(out, salt) }) },
  codex: { args: ['app-server'], stdin: CODEX_ASKS, read: readCodex },
};

/** Codex’s output so far: done once the line answering `account/read` has come. @param {string} out @param {string} salt */
function readCodex(out, salt) {
  for (const line of out.split('\n')) {
    const m = jsonOf(line);
    if (m?.id === 2) return { done: true, account: codexAccount(m.result, salt) };
  }
  return { done: false, account: null };
}

/** The text as a JSON object, or null. @param {string} text */
function jsonOf(text) {
  try {
    const v = JSON.parse(text);
    return v !== null && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null; // Not JSON: an older CLI’s words, or a line cut off, which name no account.
  }
}

/**
 * @typedef {{ spawn: (cmd: string, args: string[], opts: any) => any, env: Record<string, string | undefined>, cwd: string,
 *   setTimeout: (fn: () => void, ms: number) => any, clearTimeout: (t: any) => void, track?: Set<any> }} AccountRun
 */

/**
 * Asks the harness at path which account it’s signed in to, as an argument list (no shell), and resolves to its
 * fingerprint, or null: not signed in to an account, unknown to the harness, or no answer within ACCOUNT_MS. Its
 * output stays here. track holds the process while it runs, so its owner can stop it on close.
 * @param {string} name @param {string} path @param {AccountRun} run @param {string} salt  the run’s salt, as fingerprint takes it
 * @returns {Promise<string | null>}
 */
export function readAccount(name, path, run, salt) {
  const cmd = ACCOUNT_COMMANDS[name];
  // With no salt, createHmac would throw in the output’s handler, where nothing catches it: read nothing.
  if (!cmd || typeof salt !== 'string' || !salt) return Promise.resolve(null);
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    /** @type {any} */
    let child = null;
    /** @param {string | null} account */
    const finish = (account) => {
      if (done) return;
      done = true;
      run.clearTimeout(timer);
      run.track?.delete(child);
      if (child) stopProbe(child);
      resolve(account);
    };
    const timer = run.setTimeout(() => finish(null), ACCOUNT_MS);
    try {
      child = run.spawn(path, cmd.args, { cwd: run.cwd, env: run.env, stdio: [cmd.stdin ? 'pipe' : 'ignore', 'pipe', 'ignore'], shell: false });
    } catch {
      return finish(null);
    }
    run.track?.add(child);
    child.on('error', () => finish(null));
    child.stdin?.on('error', () => {}); // A harness that ends before reading it: its close says what happened.
    if (cmd.stdin) child.stdin?.write(cmd.stdin);
    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (/** @type {string} */ b) => {
      if (out.length >= OUTPUT_CHARS) return;
      out = (out + b).slice(0, OUTPUT_CHARS);
      const r = cmd.read(out, salt);
      if (r.done) finish(r.account);
    });
    child.on('close', (/** @type {number | null} */ code) => finish(code === 0 ? cmd.read(out, salt).account : null));
  });
}
