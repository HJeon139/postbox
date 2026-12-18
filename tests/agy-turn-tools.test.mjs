// Antigravity’s tools that only touch the agent’s own turn, such as its list of steps, never ask the person, and run in Run
// everything whatever is off (server/remote/host/agy-bypass.mjs, TURN_TOOLS). In a room on 15 December 2026 an agent’s first
// `update_steps` asked 23 seconds in, on a card with no Always allow, so each change to its list would have stopped it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideAgyTool } from '../server/remote/host/agy-hook.mjs';

const decide = (/** @type {string} */ name, /** @type {object} */ args, o = {}) =>
  decideAgyTool({ toolCall: { name, args } }, { folders: ['/ws'], cwd: '/ws', tools: [], ...o }).decision;
const steps = [
  { title: 'Read the issue', status: 'in_progress' },
  { title: 'Write the test', status: 'pending' },
];
const TURN = /** @type {[string, object][]} */ ([
  ['update_steps', { steps }],
  ['task_boundary', { TaskName: 'Read the issue' }],
  ['notify_user', { Message: 'Done.' }],
  ['command_status', { CommandId: 'c1' }],
  ['manage_inbox', { Action: 'list' }],
  ['list_permissions', {}],
  ['wait', {}],
  ['wait_5_seconds', {}],
  ['finish', {}],
]);

test('a tool that only touches the turn runs with no card in each mode, whatever is off', () => {
  for (const [name, args] of TURN)
    for (const mode of ['auto', 'bypass', 'acceptEdits', 'ask'])
      for (const tools of [[], ['shell'], ['web.fetch']]) assert.equal(decide(name, args, { mode, tools }), 'allow', `${name} in ${mode}, ${tools}`);
});

test('tools that reach further are decided as before, and in Auto by agy unless the persona turned their tool off', () => {
  const reaches = { run_command: { CommandLine: 'make' }, search_web: { query: 'x' }, notebook_execution: {}, run_workflow: {}, schedule: {}, sed_file: {} };
  for (const [name, args] of Object.entries(reaches)) {
    assert.equal(decide(name, args, { mode: 'ask' }), 'ask', name);
    assert.equal(decide(name, args, { mode: 'bypass' }), 'deny', name);
    assert.equal(decide(name, args, { mode: 'auto' }), 'deny', name);
    assert.equal(decide(name, args, { mode: 'auto', tools: ['shell', 'web.fetch'] }), 'allow', name);
  }
  // These write, delete, read another terminal or put a question to the person: Ask me asks, and Auto hands them to agy.
  for (const name of ['generate_image', 'delete_knowledge', 'read_terminal', 'search_in_file', 'ask_question', 'ask_permission', 'a_tool_of_tomorrow']) {
    assert.equal(decide(name, {}, { mode: 'ask' }), 'ask', name);
    assert.equal(decide(name, {}, { mode: 'auto' }), 'allow', name);
  }
  assert.equal(decide('a_tool_of_tomorrow', {}, { mode: 'bypass' }), 'deny');
});
