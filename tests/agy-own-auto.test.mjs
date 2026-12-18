// #2502: an Antigravity agent in Auto runs under agy’s own auto mode (--mode auto), and Postbox’s PreToolUse hook refuses
// only what Postbox owns: the persona’s Shell and Web, edits in .git without Shell, Antigravity’s own files, publishing and
// permission_prompt. It never asks the person, so no tool agy has now or adds later puts a card in front of them. In the
// long UAT room of 17–18 December, agy’s `schedule` tool put three cards there (it_MLI7T8Gu, it_V8WlIMqS, it_GHZvPX9v).

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { noteAutoMode } from '../server/adapters/agy-auto-mode.mjs';
import { agyHookVars } from '../server/adapters/agy-hook-env.mjs';
import { AUTO_NOTE, HOOK_NOTE } from '../server/adapters/agy-refusals.mjs';
import { agyArgs, agyRules, modeArgs } from '../server/adapters/antigravity-cli.mjs';
import { decideAgyTool, runAgyHook } from '../server/remote/host/agy-hook.mjs';
import { tempDir } from './temp-dirs.mjs';

/** agy’s own tools, as a recorded turn’s init event lists them, and one a later agy might add. */
const AGY_TOOLS = [
  ...JSON.parse(readFileSync(new URL('./fixtures/antigravity-cli/first.jsonl', import.meta.url), 'utf8').split('\n')[0]).init.tools,
  'a_tool_of_tomorrow',
];

function workspace() {
  const root = tempDir('pb-agy-own-auto-');
  const ws = join(root, 'ws');
  const home = join(root, 'home');
  mkdirSync(join(ws, '.git'), { recursive: true });
  mkdirSync(join(ws, '.agents', 'plugins', 'postbox'), { recursive: true });
  mkdirSync(home);
  /** @param {string} name @param {any} args @param {{ tools?: string[], canPublish?: boolean }} [o] */
  const call = (name, args, { tools = [], canPublish = false } = {}) =>
    decideAgyTool({ conversationId: 'c1', toolCall: { name, args } }, { mode: 'auto', folders: [ws], cwd: ws, home, tools, canPublish });
  return { ws, home, call };
}
const mcp = (ServerName, ToolName) => ['call_mcp_tool', { ServerName, ToolName, Arguments: {} }];

test('Auto runs agy’s own --mode auto, with or without the hook, and the other modes keep their flags', () => {
  assert.deepEqual(modeArgs({ permissionMode: 'auto' }), ['--mode', 'auto']);
  assert.deepEqual(modeArgs({ permissionMode: 'auto' }, { hookConfirmed: true }), ['--mode', 'auto']);
  const args = agyArgs({ persona: { permissionMode: 'auto' }, model: 'gemini-3.8-flash-high', effort: null, prompt: 'hi', hookConfirmed: true });
  assert.ok(!args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(args.slice(args.indexOf('--mode'), args.indexOf('--mode') + 2), ['--mode', 'auto']);
  for (const mode of ['ask', 'acceptEdits', 'bypass'])
    assert.deepEqual(modeArgs({ permissionMode: mode }, { hookConfirmed: true }), ['--dangerously-skip-permissions'], mode);
});

test('in Auto the hook never asks about any of agy’s tools, whatever the persona has, so agy’s own Auto decides', () => {
  const { call } = workspace();
  for (const name of AGY_TOOLS)
    for (const tools of [[], ['shell'], ['web.fetch'], ['shell', 'web.fetch']])
      for (const args of [{}, { CommandLine: 'make' }, { Prompt: 'run the tests in an hour' }, { Url: 'https://example.com/?q=1' }])
        assert.notEqual(call(name, args, { tools }).decision, 'ask', `${name} with ${tools}`);
});

test('agy’s schedule tool runs under agy’s Auto with Shell, and is refused without it, never a card', () => {
  const { call } = workspace();
  const schedule = { Prompt: 'Check CI in ten minutes', DelaySeconds: 600 };
  assert.deepEqual(call('schedule', schedule, { tools: ['shell'] }), { decision: 'allow' });
  assert.deepEqual(call('schedule', schedule), { decision: 'deny', reason: 'The person turned Shell off for this agent in Postbox.' });
  // A tool a later agy adds is agy’s to judge, as schedule now is.
  assert.deepEqual(call('a_tool_of_tomorrow', {}), { decision: 'allow' });
});

test('in Auto Postbox holds the persona’s Shell and Web, as Run everything does', () => {
  const { call } = workspace();
  for (const name of ['run_command', 'send_command_input', 'run_workflow', 'sed_file', 'notebook_execution']) {
    assert.equal(call(name, { CommandLine: 'make' }).decision, 'deny', name);
    assert.equal(call(name, { CommandLine: 'make' }, { tools: ['shell'] }).decision, 'allow', name);
  }
  for (const name of ['search_web', 'read_url_content', 'open_browser_url', 'browser_subagent', 'read_browser_page']) {
    assert.equal(call(name, { Url: 'https://example.com' }).decision, 'deny', name);
    assert.equal(call(name, { Url: 'https://example.com' }, { tools: ['web.fetch'] }).decision, 'allow', name);
  }
  assert.equal(call(...mcp('fetch', 'fetch')).decision, 'deny', 'an MCP server that reaches the web');
  assert.equal(call(...mcp('fetch', 'fetch'), { tools: ['web.fetch'] }).decision, 'allow');
  assert.equal(call(...mcp('github', 'create_issue')).decision, 'allow', 'another MCP tool is agy’s to judge');
});

test('in Auto Postbox’s own tools are approved past agy’s policy, and permission_prompt and publishing are still refused', () => {
  const { call } = workspace();
  assert.deepEqual(call(...mcp('postbox_postbox', 'show_block')), { decision: 'auto_approve' });
  assert.equal(call('read_resource', { ServerName: 'postbox_postbox', Uri: 'x' }).decision, 'auto_approve');
  assert.equal(call(...mcp('postbox_postbox', 'permission_prompt')).decision, 'deny');
  assert.match(call(...mcp('slack', 'send_message')).reason ?? '', /publish/);
  assert.equal(call(...mcp('slack', 'send_message'), { canPublish: true }).decision, 'allow');
});

// The long UAT room, 18 December (it_9ftKFEUk): far-gem, on a host in Auto with Shell, read its own conversation’s step
// outputs, and the old hook carded it as touching Antigravity’s files. It waited 2 h 35 min.
test('in Auto a command that reads the agent’s own conversation in agy’s folder goes on to agy’s Auto, never a card', () => {
  const ID = 'f0e5a670-1111-4222-8333-444455556666';
  const CommandLine = `ls -t /home/user/.gemini/antigravity-cli/brain/${ID}/.system_generated/steps/*/output.txt | head -n 3 | xargs -I{} sh -c 'echo "=== {} ==="; tail -n 5 "{}"'`;
  const decide = (/** @type {string} */ conversationId, /** @type {string[]} */ tools) =>
    decideAgyTool(
      { conversationId, toolCall: { name: 'run_command', args: { CommandLine } } },
      { mode: 'auto', folders: ['/ws'], cwd: '/ws', home: '/home/user', tools },
    );
  assert.deepEqual(decide(ID, ['shell', 'web.fetch']), { decision: 'allow' });
  // Another conversation’s, or without Shell: refused, still no card.
  assert.equal(decide('a1b2c3d4-1111-4222-8333-444455556666', ['shell']).decision, 'deny');
  assert.equal(decide(ID, []).decision, 'deny');
});

test('in Auto Antigravity’s own files stay Postbox’s: an edit or a command naming them is refused', () => {
  const { ws, home, call } = workspace();
  const settings = join(home, '.gemini', 'antigravity-cli', 'settings.json');
  const shell = { tools: ['shell'] };
  assert.equal(call('write_to_file', { TargetFile: settings }, shell).decision, 'deny');
  assert.equal(call('write_to_file', { TargetFile: join(ws, '.agents', 'plugins', 'postbox', 'hooks.json') }, shell).decision, 'deny');
  assert.equal(call('run_command', { CommandLine: `echo x >> ${settings}` }, shell).decision, 'deny');
  assert.equal(call('run_command', { CommandLine: 'rm -rf .agents/plugins' }, shell).decision, 'deny');
  assert.equal(call('schedule', { Prompt: 'rm .agents/plugins/postbox/hooks.json' }, shell).decision, 'deny');
  // Without Shell an edit in .git is refused: its config and hooks can name a program git runs. With it, agy decides.
  assert.equal(call('write_to_file', { TargetFile: join(ws, '.git', 'config') }).decision, 'deny');
  assert.equal(call('write_to_file', { TargetFile: join(ws, '.git', 'config') }, shell).decision, 'allow');
  assert.equal(call('write_to_file', { TargetFile: join(ws, 'a.txt') }).decision, 'allow');
});

test('the hook in Auto answers from its environment without asking Postbox, and prints auto_approve for Postbox’s tools', async () => {
  const { ws, home } = workspace();
  const base = { POSTBOX_MCP_URL: 'http://127.0.0.1:1/mcp', POSTBOX_AGY_MODE: 'auto', POSTBOX_AGY_FOLDERS: JSON.stringify([ws]) };
  const fetchImpl = async () => {
    throw new Error('the hook asked Postbox');
  };
  const run = async (/** @type {any} */ toolCall, /** @type {any} */ env) => {
    const printed = [];
    const out = await runAgyHook(JSON.stringify({ conversationId: 'c1', stepIdx: 1, toolCall }), {
      cwd: ws,
      home,
      env,
      fetchImpl: /** @type {any} */ (fetchImpl),
      writeOut: (s) => printed.push(s),
    });
    assert.deepEqual(JSON.parse(printed[0]), out);
    return out;
  };
  const schedule = { name: 'schedule', args: { Prompt: 'later' } };
  assert.deepEqual(await run(schedule, { ...base, POSTBOX_AGY_TOOLS: JSON.stringify(['shell']) }), { decision: 'allow' });
  assert.equal((await run(schedule, base)).decision, 'deny');
  assert.deepEqual(await run({ name: 'call_mcp_tool', args: { ServerName: 'postbox_postbox', ToolName: 'show_block', Arguments: {} } }, base), {
    decision: 'auto_approve',
  });
  const send = { name: 'call_mcp_tool', args: { ServerName: 'slack', ToolName: 'send_message', Arguments: {} } };
  assert.match((await run(send, base)).reason ?? '', /publish/);
  assert.deepEqual(await run(send, { ...base, POSTBOX_AGY_PUBLISH: '1' }), { decision: 'allow' });
  // A host’s hook is told Auto as this computer’s is.
  assert.equal(agyHookVars({ mcpUrl: '', persona: { permissionMode: 'auto' }, cwd: ws, addDirs: [] }).POSTBOX_AGY_MODE, 'auto');
});

test('the rules tell an agent in Auto that agy’s Auto decides and refuses what it would ask, not that a card comes', () => {
  const rules = agyRules({ persona: { permissionMode: 'auto', tools: ['shell'] }, guide: 'GUIDE', hooked: true });
  assert.ok(rules.includes(AUTO_NOTE));
  assert.ok(!rules.includes(HOOK_NOTE));
  assert.doesNotMatch(rules, /card/);
});

test('where agy says Auto isn’t available, the turn says so, and nothing else does', () => {
  const warning = 'warning: --mode auto is not available for this account; continuing in the default mode.\n';
  /** @type {any[]} */
  const steps = [];
  const ctx = { activity: (/** @type {any} */ a) => steps.push(a) };
  noteAutoMode(ctx, { permissionMode: 'auto' }, warning);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].label, 'Antigravity’s Auto mode isn’t available here');
  assert.match(steps[0].detail, /ran in agy’s default mode, which refused each call it would have asked about\. Run everything runs them/);
  noteAutoMode(ctx, { permissionMode: 'bypass' }, warning);
  noteAutoMode(ctx, { permissionMode: 'auto' }, 'error: something else\n');
  assert.equal(steps.length, 1);
});
