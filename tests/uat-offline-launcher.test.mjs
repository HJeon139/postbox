// `- outside: none` (tools/uat/offline-launcher.mjs): a scenario’s agents reach nothing outside this computer.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeArgs } from '../server/adapters/claude-code-args.mjs';
import { offlineArgs, SANDBOX } from '../tools/uat/offline-launcher.mjs';
import { outsideEnv } from '../tools/uat/run-env.mjs';
import { parseScenario } from '../tools/uat/scenario.mjs';

const after = (args, flag) => args[args.indexOf(flag) + 1];
const persona = { handle: 'developer', backend: 'claude-code', tools: ['shell', 'web.fetch'], permissionMode: 'auto', usesHostSetup: false };

test('an agent’s turn runs in a sandbox with no network, no way out of it, and no web tools', () => {
  const before = claudeArgs({ persona, sessionId: 's', resume: false, mcpUrl: 'http://127.0.0.1:1/mcp', guide: 'You are @developer' });
  const args = offlineArgs(before);
  const settings = JSON.parse(after(args, '--settings'));
  assert.deepEqual(settings.sandbox, SANDBOX);
  assert.deepEqual(SANDBOX.network, { allowedDomains: [], strictAllowlist: true });
  assert.equal(SANDBOX.allowUnsandboxedCommands, false);
  assert.equal(SANDBOX.failIfUnavailable, true);
  assert.equal(settings.outputStyle, 'default', 'Postbox’s own settings stay');
  const denied = args.slice(args.indexOf('--disallowedTools') + 1);
  for (const tool of ['WebFetch', 'WebSearch']) assert.ok(denied.includes(tool), tool);
  assert.ok(args.includes('--strict-mcp-config'), 'an Isolated agent loads Postbox’s server only');
  assert.equal(args.filter((a) => a === '--settings').length, 1);
});

test('a call with no settings of its own gets the sandbox too, and a version probe is left alone', () => {
  assert.deepEqual(JSON.parse(after(offlineArgs(['-p', 'hi']), '--settings')), { sandbox: SANDBOX });
  assert.deepEqual(offlineArgs(['--version']), ['--version']);
});

test('only a scenario that says so is put behind the launcher, and one it can’t cover is refused', () => {
  const scenario = (lines, phase = '') => parseScenario(`# S\n\n${lines}\n\nText.\n\n## Phase 1: Ask\n${phase}\nAsk.\n`);
  assert.deepEqual(outsideEnv(scenario('- agents: developer')), {});
  const env = outsideEnv(scenario('- outside: none'));
  assert.match(env.POSTBOX_CLAUDE_BIN, /offline-launcher\.mjs$/);
  assert.ok(env.POSTBOX_UAT_REAL_BIN && !env.POSTBOX_UAT_REAL_BIN.endsWith('offline-launcher.mjs'));
  assert.throws(() => outsideEnv(scenario('- outside: none\n- backends: critic=codex')), /covers Claude Code agents/);
  assert.throws(() => outsideEnv(scenario('- outside: none', '\n- fault: fail-before-output developer 1\n')), /covers Claude Code agents/);
});
