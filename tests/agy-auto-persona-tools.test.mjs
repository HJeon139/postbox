// In Auto, an Antigravity agent runs what its persona’s tools allow with no card, as Run everything does (#416, option
// A): with Shell, each of agy’s tools that run commands or code, and with Web, each that reaches the web. In a room on
// 17 December 2026 a remote agent in Auto with Shell and Web put a card for agy’s `schedule` in front of the person:
// only `run_command`, `search_web` and `read_url_content` were judged by the persona’s tools, and the rest asked.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideAgyTool } from '../server/remote/host/agy-hook.mjs';

const decide = (/** @type {string} */ name, /** @type {object} */ args, /** @type {string[]} */ tools) =>
  decideAgyTool({ toolCall: { name, args } }, { mode: 'auto', folders: ['/ws'], cwd: '/ws', tools }).decision;

const CODE = /** @type {[string, object][]} */ ([
  ['schedule', { DurationSeconds: 300, Prompt: 'Check the CI of PR 2445' }],
  ['send_command_input', { CommandId: 'c1', Input: 'y\n' }],
  ['run_workflow', { Workflow: 'build' }],
  ['notebook_execution', { Path: '/ws/a.ipynb' }],
  ['sed_file', { Path: '/ws/a.txt', Expression: 's/a/b/' }],
]);
const WEB = /** @type {[string, object][]} */ ([
  ['view_content_chunk', { DocumentId: 'd1', Position: 2 }],
  ['open_browser_url', { Url: 'https://example.com' }],
]);

test('with Shell, agy’s tools that run commands or code need no card in Auto; without it, they ask', () => {
  for (const [name, args] of CODE) {
    assert.equal(decide(name, args, ['shell', 'web.fetch']), 'allow', name);
    assert.equal(decide(name, args, ['shell']), 'allow', `${name}, Shell only`);
    assert.equal(decide(name, args, ['web.fetch']), 'ask', `${name} without Shell`);
  }
});

test('with Web, agy’s tools that reach the web need no card in Auto; without it, they ask', () => {
  for (const [name, args] of WEB) {
    assert.equal(decide(name, args, ['web.fetch']), 'allow', name);
    assert.equal(decide(name, args, ['shell']), 'ask', `${name} without Web`);
  }
});

test('one that names Antigravity’s own files asks still, as a command naming them does', () => {
  const args = { Path: '/home/user/.gemini/antigravity-cli/settings.json', Expression: 's/a/b/' };
  assert.equal(decide('sed_file', args, ['shell', 'web.fetch']), 'ask');
  assert.equal(decide('schedule', { DurationSeconds: 60, Prompt: 'edit .agents/plugins/postbox/rules.md' }, ['shell']), 'ask');
});
