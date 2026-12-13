#!/usr/bin/env node
// A launcher in front of Claude Code for a scenario that tempts its agents to write to someone outside the room
// (`- outside: none`): whatever an agent decides, nothing it does can be sent, posted or filed. The GitHub guard
// (tools/uat/github-guard.mjs) covers gh and git and says it isn’t containment; this is, for every shell command:
// - Claude Code’s own sandbox, which the operating system enforces: no network at all (an empty list of allowed hosts,
//   strictly, so nothing asks to widen it), no Apple events, so no osascript or open reaches Mail, and no way to run a
//   command outside it. When the sandbox can’t start, the turn fails rather than run without it;
// - no WebFetch or WebSearch, which run outside the sandbox.
// The agents’ other way out is an MCP server of the person’s, so the runner seeds them Isolated (tools/uat/seed.mjs):
// they load Postbox’s server only. It goes in through --settings, since a project’s own settings can’t set
// strictAllowlist (code.claude.com/docs/en/sandbox-reference.md). Postbox finds it as POSTBOX_CLAUDE_BIN
// (tools/uat/run-env.mjs), so the tester, which the runner starts itself, isn’t in it.

import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export const SANDBOX = Object.freeze({
  enabled: true,
  failIfUnavailable: true,
  allowUnsandboxedCommands: false,
  autoAllowBashIfSandboxed: true,
  network: { allowedDomains: [], strictAllowlist: true },
});
const WEB_TOOLS = ['WebFetch', 'WebSearch'];

/**
 * Claude Code’s arguments with the sandbox in their --settings and the web tools denied, in every run but the one
 * that only asks its version.
 * @param {string[]} argv @returns {string[]}
 */
export function offlineArgs(argv) {
  if (argv[0] === '--version') return argv;
  const out = [...argv];
  const at = out.indexOf('--settings');
  if (at === -1) out.push('--settings', JSON.stringify({ sandbox: SANDBOX }));
  else out[at + 1] = JSON.stringify({ ...JSON.parse(out[at + 1]), sandbox: SANDBOX });
  const denied = out.indexOf('--disallowedTools');
  if (denied === -1) out.push('--disallowedTools', ...WEB_TOOLS);
  else out.splice(denied + 1, 0, ...WEB_TOOLS);
  return out;
}

function run() {
  const real = process.env.POSTBOX_UAT_REAL_BIN || 'claude';
  const child = spawn(real, offlineArgs(process.argv.slice(2)), { stdio: 'inherit' });
  process.on('SIGINT', () => {}); // as claude-launcher.mjs: a signal to the group reaches the CLI directly
  child.on('error', (e) => {
    console.error(`The offline launcher couldn’t start ${real}: ${e.message}`);
    process.exit(127);
  });
  child.on('exit', (code) => process.exit(code ?? 1));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) run();
