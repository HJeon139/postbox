// Run everything with Web on, for an Antigravity agent with Shell or publishing off: Postbox’s hook refuses what’s off and
// nothing else (server/remote/host/agy-bypass.mjs). Web off is tests/agy-bypass.test.mjs’s.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { agyHookWanted } from '../server/adapters/agy-args.mjs';
import { decideAgyTool, HOOK_SCRIPT } from '../server/remote/host/agy-hook.mjs';
import { tempDir } from './temp-dirs.mjs';

const ws = tempDir('pb-agy-web-on-');
const decide = (/** @type {string} */ name, /** @type {object} */ args, /** @type {string[]} */ tools, canPublish = false) =>
  decideAgyTool({ toolCall: { name, args } }, { mode: 'bypass', folders: [ws], cwd: ws, tools, canPublish }).decision;
const ALL = ['shell', 'web.fetch'];
const PUBLISH = { ServerName: 'slack', ToolName: 'send_message', Arguments: {} };

test('the hook runs in Run everything when something it can refuse is off, and in Auto always', () => {
  const wanted = (/** @type {string[]} */ tools, canPublish = false, permissionMode = 'bypass') => agyHookWanted({ permissionMode, tools, canPublish });
  assert.equal(wanted(ALL, true), false, 'nothing is off');
  assert.equal(wanted(ALL), true, 'publishing is');
  assert.equal(wanted(['web.fetch'], true), true, 'Shell is');
  assert.equal(wanted(['shell'], true), true, 'Web is');
  assert.equal(wanted(ALL, true, 'auto'), true);
});

test('with Shell off, the tools known to run a command or code are refused', () => {
  for (const [name, args] of Object.entries({
    run_command: { CommandLine: 'ls' },
    notebook_execution: {},
    run_workflow: {},
    send_command_input: {},
    sed_file: {},
  })) {
    assert.equal(decide(name, args, ['web.fetch'], true), 'deny', name);
    assert.equal(decide(name, args, ALL), 'allow', name);
  }
});

test('with publishing off, a tool that publishes is refused, and any other MCP tool runs', () => {
  assert.equal(decide('call_mcp_tool', PUBLISH, ALL), 'deny');
  assert.equal(decide('call_mcp_tool', PUBLISH, ALL, true), 'allow');
  assert.equal(decide('call_mcp_tool', { ServerName: 'github', ToolName: 'list_issues' }, ['web.fetch']), 'allow');
});

test('everything else runs as it did: subagents, the web, files, and a tool Postbox doesn’t know', () => {
  const rest = {
    invoke_subagent: {},
    manage_subagents: {},
    send_message: {},
    search_web: { query: 'x' },
    browser_subagent: {},
    write_to_file: { TargetFile: '/etc/x' },
  };
  for (const tools of [ALL, ['web.fetch']])
    for (const [name, args] of Object.entries({ ...rest, a_tool_of_tomorrow: {} })) assert.equal(decide(name, args, tools), 'allow', `${name}, ${tools}`);
});

test('an edit to Postbox’s running code is refused only with Shell off, when the hook must guard itself', () => {
  for (const TargetFile of [HOOK_SCRIPT, join(ws, '.agents', 'plugins', 'postbox', 'hooks.json')]) {
    assert.equal(decide('write_to_file', { TargetFile }, ALL), 'allow', TargetFile);
    assert.equal(decide('write_to_file', { TargetFile }, ['web.fetch']), 'deny', TargetFile);
    assert.equal(decide('write_to_file', { TargetFile }, ['shell']), 'deny', 'with Web off, as before');
  }
});
