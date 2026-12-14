// How the tester and the verifier sign in to Claude Code: the person’s own sign-in and nothing else of their setup, in a
// settings file that goes when the run does (tools/uat/tester.mjs).

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { REFUSE_OTHER_SESSIONS } from '../../shared/claude-inbound.mjs';

/**
 * How the person’s Claude Code signs in, taken from their user settings, so the tester keeps it while it leaves the
 * rest of their setup out (`--setting-sources project`). On a machine that reaches Claude through Bedrock, the
 * credentials come from a command in the user settings (awsCredentialExport, awsAuthRefresh), and the model names
 * from modelOverrides: without them, the tester fell back to the default AWS credentials, whose token had expired,
 * while `claude -p` in a terminal worked. Only those keys, and the sign-in variables of `env`, are kept.
 * @param {{ read?: (path: string) => string, dir?: string }} [opts]  injected by tests
 * @returns {Record<string, unknown>}
 */
export function signInSettings({ dir = process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), read = (p) => readFileSync(p, 'utf8') } = {}) {
  let user;
  try {
    user = JSON.parse(read(join(dir, 'settings.json')));
  } catch {
    return {};
  }
  if (!user || typeof user !== 'object') return {};
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const k of ['awsCredentialExport', 'awsAuthRefresh', 'apiKeyHelper', 'modelOverrides']) if (user[k] !== undefined) out[k] = user[k];
  const env = Object.fromEntries(
    Object.entries(user.env && typeof user.env === 'object' ? user.env : {}).filter(([k]) => /^(?:AWS_|ANTHROPIC_|CLAUDE_CODE_USE_)/.test(k)),
  );
  if (Object.keys(env).length) out.env = env;
  return out;
}

/**
 * `--settings` with the sign-in, when the person’s settings have one, and always the refusal of other sessions’
 * messages: an agent under test runs as the same user, and could otherwise write into the tester’s turn and sway its
 * verdict (#2072). It goes in a file only this user can read, written once per run and removed when the run exits, not
 * inline: an inline value shows in the process list for as long as the tester runs, and `env` can hold a key.
 */
let signInFile;
export const signIn = () => {
  if (signInFile === undefined) {
    const dir = mkdtempSync(join(tmpdir(), 'postbox-uat-'));
    signInFile = join(dir, 'settings.json');
    writeFileSync(signInFile, JSON.stringify({ ...signInSettings(), ...REFUSE_OTHER_SESSIONS }), { mode: 0o600 });
    const remove = () => rmSync(dir, { recursive: true, force: true });
    process.once('exit', remove);
    // Ctrl+C or a kill skips 'exit': remove it, then let the signal end the run as it would have, unless the
    // run handles the signal itself (tools/uat/stop.mjs) and exits once it has cleaned up, which runs 'exit'.
    for (const sig of ['SIGINT', 'SIGTERM'])
      process.once(sig, () => {
        remove();
        if (!process.listenerCount(sig)) process.kill(process.pid, sig);
      });
  }
  return ['--settings', signInFile];
};
