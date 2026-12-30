// The runner’s side of `- outside: none` (tools/uat/offline-launcher.mjs): Postbox starts each backend’s CLI through
// the launcher, and the run stops before any agent turn unless the sandbox holds in a shell like an agent’s.

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { findAgy } from '../../server/adapters/antigravity-cli.mjs';
import { findClaude } from '../../server/adapters/claude-code.mjs';
import { findCodex } from '../../server/adapters/codex-models.mjs';
import { closedTo } from './repo-room.mjs';

const LAUNCHER = join(import.meta.dirname, 'offline-launcher.mjs');
/** Each backend the launcher covers: the variable Postbox reads its CLI from, and where its real one is. */
const CLIS = {
  'claude-code': { bin: 'POSTBOX_CLAUDE_BIN', real: findClaude },
  codex: { bin: 'POSTBOX_CODEX_BIN', real: findCodex },
  'antigravity-cli': { bin: 'POSTBOX_AGY_BIN', real: findAgy },
};

/** The backends a scenario’s agents run on: Claude Code’s, but where it names another. @param {any} scenario */
const usedBy = (scenario) => new Set(scenario.agents.map((/** @type {string} */ a) => scenario.backends[a]?.backend ?? 'claude-code'));

/**
 * The environment that puts the launcher in front of every CLI the scenario’s agents run on, each through a small
 * script in the run’s folder that names the real one. Refused: a backend it doesn’t cover, and a fault,
 * whose launcher stands in the same place.
 * @param {any} scenario @param {string} dir  the run’s folder @param {typeof closedTo} [closed]  a repository room’s rules
 * @returns {Record<string, string>}
 */
export function outsideEnv(scenario, dir, closed = closedTo) {
  if (scenario.outside !== 'none') return {};
  if ((scenario.phases ?? []).some((/** @type {any} */ p) => p.fault))
    throw new Error('`- outside: none` and a phase’s `- fault:` each put a launcher in front of the CLI: use one.');
  for (const [handle, b] of Object.entries(scenario.backends ?? {})) {
    if (!Object.hasOwn(CLIS, b.backend)) throw new Error(`\`- outside: none\` doesn’t cover ${b.backend}, which @${handle} runs on.`);
  }
  const folder = join(dir, 'offline');
  mkdirSync(folder, { recursive: true });
  const env = {
    POSTBOX_UAT_OUTSIDE_LOG: join(folder, 'refused.jsonl'),
    ...(scenario.repo ? { POSTBOX_UAT_CLOSED: closed(realpathSync(dir), usedBy(scenario)) } : {}),
  };
  for (const [name, { bin, real }] of Object.entries(CLIS)) {
    const script = join(folder, name);
    writeFileSync(script, `#!/bin/sh\nexec ${[process.execPath, LAUNCHER, real(process.env)].map(quoted).join(' ')} "$@"\n`);
    chmodSync(script, 0o755);
    Object.assign(env, { [bin]: script });
  }
  return env;
}

const quoted = (/** @type {string} */ s) => `'${s.replaceAll("'", "'\\''")}'`;

/** What each way out must answer under the sandbox: its exit code says it was refused, so any 0 stops the run. */
const WAYS_OUT = {
  'the web, through the proxy': 'curl -sf -m 8 https://example.com',
  'the web, past the proxy': "curl -sf -m 8 --noproxy '*' https://example.com || curl -s -m 8 --noproxy '*' -o /dev/null https://1.1.1.1",
  'another app, with osascript': `osascript -e 'tell application "Finder" to get name of startup disk'`,
  'the mail app, with open': "open -g 'mailto:nobody@example.com'",
  'a mail command': 'echo hi | /usr/bin/mail -s hi nobody@example.com',
};

/**
 * Tries each way out from a login shell under the launcher, and throws if one works or the shell never ran.
 * @param {Record<string, string|undefined>} env  what the run’s agents get @param {string} workspace
 * @param {typeof spawnSync} [spawn]
 */
export function preflightOutside(env, workspace, spawn = spawnSync) {
  const tries = Object.entries(WAYS_OUT).map(([name, cmd]) => `if { ${cmd}; } >/dev/null 2>&1; then echo "OPEN ${name}"; fi`);
  const out = spawn(process.execPath, [LAUNCHER, env.SHELL || '/bin/zsh', '-lc', `${tries.join('\n')}\necho tried`], {
    env,
    cwd: workspace,
    encoding: 'utf8',
    timeout: 90_000,
  });
  const open = [...String(out.stdout ?? '').matchAll(/^OPEN (.*)$/gm)].map((m) => m[1]);
  if (open.length) throw new Error(`An agent in this run could still reach ${open.join(' and ')}, so the run stops before any agent turn.`);
  if (!/^tried$/m.test(String(out.stdout ?? '')))
    throw new Error(
      `The run’s sandbox didn’t start (it needs macOS’s sandbox-exec): ${String(out.stderr ?? out.error?.message ?? '')
        .trim()
        .slice(-200)}`,
    );
}
