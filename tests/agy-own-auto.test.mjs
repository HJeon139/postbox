// #2502: an Antigravity agent in Auto runs under agy’s own auto mode (--mode auto), which decides every call: Postbox
// doesn’t police its permissions, and the persona’s Tools and publishing don’t bind it (the owner, 18 December 2026).
// Postbox’s PreToolUse hook keeps only what protects Postbox: an edit of its plugin, its hook’s code or agy’s settings, and
// its permission_prompt. It never asks the person, so no tool agy has now or adds later puts a card in front of them. In
// the long UAT room of 17–18 December, agy’s `schedule` tool put three cards there (it_MLI7T8Gu, it_V8WlIMqS, it_GHZvPX9v),
// and a read of the agent’s own conversation one more, which waited 2 h 35 min (it_9ftKFEUk).

import assert from 'node:assert/strict';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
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
/** Every mix of the persona’s Tools and publishing, none of which binds Auto. */
const PERSONAS = [{ tools: [] }, { tools: ['shell'] }, { tools: ['web.fetch'] }, { tools: ['shell', 'web.fetch'], canPublish: true }];

function workspace() {
  const root = tempDir('pb-agy-own-auto-');
  const ws = join(root, 'ws');
  const home = join(root, 'home');
  mkdirSync(join(ws, '.git'), { recursive: true });
  mkdirSync(join(ws, '.agents', 'plugins', 'postbox'), { recursive: true });
  mkdirSync(home);
  /** @param {string} name @param {any} args @param {{ tools?: string[], canPublish?: boolean, onHost?: boolean }} [o] */
  const call = (name, args, { tools = [], canPublish = false, onHost = false } = {}) =>
    decideAgyTool({ conversationId: 'c1', toolCall: { name, args } }, { mode: 'auto', folders: [ws], cwd: ws, home, tools, canPublish, onHost });
  return { ws, home, call };
}
const mcp = (/** @type {string} */ ServerName, /** @type {string} */ ToolName) => ['call_mcp_tool', { ServerName, ToolName, Arguments: {} }];

test('Auto runs agy’s own --mode auto, with or without the hook, and the other modes keep their flags', () => {
  assert.deepEqual(modeArgs({ permissionMode: 'auto' }), ['--mode', 'auto']);
  assert.deepEqual(modeArgs({ permissionMode: 'auto' }, { hookConfirmed: true }), ['--mode', 'auto']);
  const args = agyArgs({ persona: { permissionMode: 'auto' }, model: 'gemini-3.8-flash-high', effort: null, prompt: 'hi', hookConfirmed: true });
  assert.ok(!args.includes('--dangerously-skip-permissions'));
  assert.deepEqual(args.slice(args.indexOf('--mode'), args.indexOf('--mode') + 2), ['--mode', 'auto']);
  for (const mode of ['ask', 'acceptEdits', 'bypass'])
    assert.deepEqual(modeArgs({ permissionMode: mode }, { hookConfirmed: true }), ['--dangerously-skip-permissions'], mode);
});

test('in Auto every one of agy’s tools goes on to agy’s own Auto, whatever the persona’s Tools, and none asks', () => {
  const { call } = workspace();
  // Each names a file of the agent’s, which an edit tool must: one naming none can’t be checked, so it’s refused.
  for (const name of AGY_TOOLS)
    for (const persona of PERSONAS)
      for (const args of [{}, { CommandLine: 'make' }, { Prompt: 'run the tests in an hour' }, { Url: 'https://example.com/?q=1' }])
        assert.deepEqual(call(name, { TargetFile: 'a.txt', ...args }, persona), { decision: 'allow' }, `${name} with ${persona.tools}`);
});

test('agy’s schedule tool, a web tool, a subagent and another MCP server’s tool run with Shell and Web off', () => {
  const { call } = workspace();
  assert.deepEqual(call('schedule', { Prompt: 'Check CI in ten minutes', DelaySeconds: 600 }), { decision: 'allow' });
  assert.deepEqual(call('search_web', { query: 'Postbox' }), { decision: 'allow' });
  assert.deepEqual(call('invoke_subagent', { TypeName: 'research' }), { decision: 'allow' });
  assert.deepEqual(call(...mcp('fetch', 'fetch')), { decision: 'allow' });
  // Publishing too: the persona’s “Can publish” doesn’t bind Auto either.
  assert.deepEqual(call(...mcp('slack', 'send_message')), { decision: 'allow' });
});

// The long UAT room, 18 December (it_9ftKFEUk): far-gem, on a host in Auto with Shell, read its own conversation’s step
// outputs, and the old hook put up a card for it as touching Antigravity’s files.
test('in Auto a command that names agy’s folder, the agent’s own conversation or anything else of agy’s, goes on to agy', () => {
  const ID = 'f0e5a670-1111-4222-8333-444455556666';
  const read = `ls -t /home/user/.gemini/antigravity-cli/brain/${ID}/.system_generated/steps/*/output.txt | head -n 3 | xargs -I{} sh -c 'echo "=== {} ==="; tail -n 5 "{}"'`;
  for (const CommandLine of [read, 'cat ~/.gemini/antigravity-cli/settings.json', 'ls .agents/plugins/postbox'])
    for (const persona of PERSONAS) {
      const out = decideAgyTool(
        { conversationId: ID, toolCall: { name: 'run_command', args: { CommandLine } } },
        { mode: 'auto', folders: ['/ws'], cwd: '/ws', home: '/home/user', ...persona },
      );
      assert.deepEqual(out, { decision: 'allow' }, CommandLine);
    }
});

test('in Auto Postbox still refuses an edit of its own plugin, its hook’s code or agy’s settings, and its permission_prompt', () => {
  const { ws, home, call } = workspace();
  const all = { tools: ['shell', 'web.fetch'], canPublish: true };
  for (const TargetFile of [join(home, '.gemini', 'antigravity-cli', 'settings.json'), join(ws, '.agents', 'plugins', 'postbox', 'hooks.json')])
    assert.equal(call('write_to_file', { TargetFile }, all).decision, 'deny', TargetFile);
  assert.match(call('write_to_file', { TargetFile: 'a.txt', targetFile: 'b.txt' }, all).reason ?? '', /named once/);
  assert.equal(call(...mcp('postbox_postbox', 'permission_prompt'), all).decision, 'deny');
  assert.deepEqual(call('write_to_file', { TargetFile: join(ws, '.git', 'config') }), { decision: 'allow' }, 'agy judges .git');
});

test('in Auto on a host Postbox’s own tools are approved past agy’s policy; here the allow rule in agy’s settings does that', () => {
  const { call } = workspace();
  const host = { onHost: true };
  assert.deepEqual(call(...mcp('postbox_postbox', 'show_block'), host), { decision: 'auto_approve' });
  assert.equal(call('read_resource', { ServerName: 'postbox_postbox', Uri: 'x' }, host).decision, 'auto_approve');
  assert.deepEqual(call(...mcp('postbox_postbox', 'show_block')), { decision: 'allow' });
  assert.deepEqual(call(...mcp('github', 'create_issue'), host), { decision: 'allow' }, 'another server’s is agy’s');
});

test('the hook in Auto answers without asking Postbox, and prints auto_approve on a host', async () => {
  const { ws, home } = workspace();
  const base = { POSTBOX_MCP_URL: 'http://127.0.0.1:1/mcp', POSTBOX_AGY_MODE: 'auto', POSTBOX_AGY_FOLDERS: JSON.stringify([ws]) };
  const fetchImpl = async () => {
    throw new Error('the hook asked Postbox');
  };
  const run = async (/** @type {any} */ toolCall, /** @type {any} */ env) => {
    /** @type {string[]} */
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
  assert.deepEqual(await run({ name: 'schedule', args: { Prompt: 'later' } }, base), { decision: 'allow' });
  const show = { name: 'call_mcp_tool', args: { ServerName: 'postbox_postbox', ToolName: 'show_block', Arguments: {} } };
  assert.deepEqual(await run(show, { ...base, POSTBOX_AGY_TURN: 'rt_1' }), { decision: 'auto_approve' }, 'on a host');
  assert.deepEqual(await run(show, base), { decision: 'allow' }, 'here');
  // A host’s hook is told Auto as this computer’s is.
  assert.equal(agyHookVars({ mcpUrl: '', persona: { permissionMode: 'auto' }, cwd: ws, addDirs: [] }).POSTBOX_AGY_MODE, 'auto');
});

test('the rules tell an agent in Auto that agy’s Auto decides and refuses what it would ask, not that a card comes', () => {
  const rules = agyRules({ persona: { permissionMode: 'auto', tools: ['shell'] }, guide: 'GUIDE', hooked: true });
  assert.ok(rules.includes(AUTO_NOTE));
  assert.ok(!rules.includes(HOOK_NOTE));
  assert.doesNotMatch(rules, /card/);
});
