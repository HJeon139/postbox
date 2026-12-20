// #2505: the conformance check that reads which tools Codex offers the model in an advisor’s ask. On Codex 0.179 the
// ask’s `features.unified_exec=false` left `unified_exec` on in `codex features list`, so the check must fail on a
// request whose tools hold exec_command, whatever the arguments said. Each tool is shaped as a Responses request
// carries it: a function or custom tool by its name, a built-in by its type.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askToolsResult, codexAskToolsCheck, READS_OR_RUNS, toolName } from '../tools/conformance/codex-ask-tools.mjs';
import { BACKENDS } from '../tools/conformance/run.mjs';

const fn = (/** @type {string} */ name) => ({ type: 'function', name, description: '', strict: false, parameters: { type: 'object', properties: {} } });
const SAFE = [fn('update_plan'), { type: 'web_search' }, { type: 'custom', name: 'apply_patch', description: '' }];
const asked = (/** @type {any[]} */ tools) => ({ path: '/v1/responses', body: { model: 'm', input: [], tools } });

test('an ask whose tools hold exec_command fails, naming it', () => {
  const r = askToolsResult([asked([...SAFE, fn('exec_command'), fn('write_stdin')])]);
  assert.equal(r.ok, false);
  assert.match(r.detail, /^it offers exec_command, write_stdin \(all: update_plan, web_search, apply_patch, exec_command, write_stdin\)$/);
});

test('a shell offered as a built-in tool, by its type alone, fails too', () => {
  const r = askToolsResult([asked([...SAFE, { type: 'local_shell' }])]);
  assert.equal(r.ok, false);
  assert.match(r.detail, /it offers local_shell/);
});

test('a shell in a later request of the ask fails it, though the first had none', () => {
  assert.equal(askToolsResult([asked(SAFE), asked([...SAFE, fn('shell')])]).ok, false);
});

test('exec_command inside a namespace of functions fails, named under it, though the namespace’s own name is harmless', () => {
  // The Responses namespace as Codex sends one (its ResponsesApiNamespace): member tools in the namespace’s own `tools`.
  const functions = { type: 'namespace', name: 'functions', description: '', tools: [fn('update_plan'), fn('exec_command')] };
  const r = askToolsResult([asked([{ type: 'web_search' }, functions])]);
  assert.equal(r.ok, false);
  assert.equal(r.detail, 'it offers functions.exec_command (all: web_search, functions.update_plan, functions.exec_command)');
});

test('an ask with only planning, web search and patching passes, and lists what it offered', () => {
  const r = askToolsResult([asked(SAFE)]);
  assert.equal(r.ok, true);
  assert.equal(r.detail, '1 request(s), tools: update_plan, web_search, apply_patch');
});

test('an ask Codex sent no request for fails, with why the ask ended, rather than passing on an empty list', () => {
  const r = askToolsResult([{ path: '/v1/models', body: null }], 'Codex app-server exited with code 1');
  assert.equal(r.ok, false);
  assert.equal(r.detail, 'Codex sent the model no request: Codex app-server exited with code 1');
});

test('a request with no tools list fails: what Codex offered is unknown, not none', () => {
  assert.equal(askToolsResult([{ path: '/v1/responses', body: { model: 'm', input: [] } }]).ok, false);
});

test('every tool that runs a command or reads the disk is caught by name, and the harmless ones aren’t', () => {
  const reading = ['shell', 'shell_command', 'local_shell', 'exec_command', 'write_stdin', 'read_file', 'list_dir', 'grep_files', 'view_image', 'js_repl'];
  for (const name of reading) assert.ok(READS_OR_RUNS.test(name), name);
  for (const name of ['update_plan', 'web_search', 'apply_patch']) assert.equal(READS_OR_RUNS.test(name), false, name);
  assert.equal(toolName({ type: 'function', function: { name: 'shell' } }), 'shell');
});

test('the Codex conformance run runs the ask’s tools check', () => {
  assert.ok(BACKENDS.codex.checks.includes(codexAskToolsCheck));
});
