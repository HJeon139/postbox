// A call to Antigravity’s tools names each parameter once, as the tool’s schema spells it. Postbox’s hook refuses any other,
// and says so, since it decides by those names (server/remote/host/agy-paths.mjs, unclearName).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { decideAgyTool } from '../server/remote/host/agy-hook.mjs';
import { unclearName } from '../server/remote/host/agy-paths.mjs';
import { tempDir } from './temp-dirs.mjs';

const ws = tempDir('pb-agy-names-');
const decide = (/** @type {string} */ name, /** @type {object} */ args, o = {}) =>
  decideAgyTool({ toolCall: { name, args } }, { mode: 'ask', folders: [ws], cwd: ws, tools: ['shell', 'web.fetch'], ...o });

/** Each tool’s call as agy sends it, with another spelling of a parameter it has. */
const CALLS = /** @type {[string, object, string][]} */ ([
  ['read_file', { Path: 'a.txt' }, 'path'],
  ['view_file', { AbsolutePath: 'a.txt' }, 'absolutePath'],
  ['list_dir', { DirectoryPath: '.' }, 'DIRECTORYPATH'],
  ['find_by_name', { SearchDirectory: '.', Pattern: '*' }, 'searchdirectory'],
  ['grep_search', { SearchPath: '.', Query: 'x' }, 'searchPath'],
  ['write_to_file', { TargetFile: 'a.txt' }, 'targetFile'],
  ['run_command', { CommandLine: 'ls' }, 'commandline'],
  ['run_command', { CommandLine: 'ls', Cwd: '.' }, 'cwd'],
  ['call_mcp_tool', { ServerName: 'postbox_postbox', ToolName: 'show_block' }, 'servername'],
  ['call_mcp_tool', { ServerName: 'postbox_postbox', ToolName: 'show_block' }, 'toolName'],
]);

test('a call that names each parameter once, as agy spells it, is decided as ever', () => {
  for (const [name, args] of CALLS) assert.notEqual(decide(name, args).decision, 'deny', name);
});

test('a call with a parameter in two spellings is refused in each mode the hook decides by them, and told how to name it', () => {
  for (const [name, args, other] of CALLS)
    for (const o of [{}, { tools: [] }, { mode: 'acceptEdits' }, { mode: 'bypass', tools: ['shell'] }, { mode: 'bypass' }]) {
      const out = decide(name, { ...args, [other]: 'x' }, o);
      assert.equal(out.decision, 'deny', `${name} with ${other}`);
      assert.match(out.reason ?? '', /named once, spelled as the tool’s schema spells it/);
    }
});

test('so is one whose only spelling isn’t the schema’s, beside another path or alone', () => {
  assert.equal(decide('read_file', { Path: 'a.txt', targetfile: 'b.txt' }).decision, 'deny');
  assert.equal(decide('write_to_file', { TargetFile: 'a.txt', path: 'b.txt' }).decision, 'deny');
  for (const args of [{ commandline: 'ls' }, { CommandLine: 'ls', cwd: '.' }]) assert.equal(decide('run_command', args).decision, 'deny');
  assert.equal(decide('call_mcp_tool', { ServerName: 'slack', toolname: 'send_message' }, { mode: 'bypass' }).decision, 'deny');
});

test('a parameter with no one spelling may have either, but once', () => {
  for (const args of [{ Url: 'https://example.com/' }, { url: 'https://example.com/' }]) assert.notEqual(decide('read_url_content', args).decision, 'deny');
  assert.equal(decide('read_url_content', { Url: 'https://example.com/', url: 'https://example.com/b' }).decision, 'deny');
});

test('in Auto agy reads the call, so only an edit, whose paths Postbox checks for its own files, is refused for its spelling (#2502)', () => {
  const auto = { mode: 'auto' };
  assert.equal(decide('write_to_file', { TargetFile: 'a.txt', targetFile: 'x' }, auto).decision, 'deny');
  assert.equal(decide('read_file', { Path: 'a.txt', path: 'x' }, auto).decision, 'allow');
  assert.equal(decide('run_command', { CommandLine: 'ls', commandline: 'x' }, auto).decision, 'allow');
});

test('a tool the hook doesn’t decide by those names keeps its own schema’s spelling, but names each once', () => {
  // agy’s binary has a schema whose `path` is lower-case: refused, its every call would be, however it was made again.
  assert.equal(decide('read_sandbox_file', { path: '/outputs/a.txt' }, { mode: 'ask' }).decision, 'ask');
  assert.equal(decide('generate_image', { path: 'a.png' }, { mode: 'bypass' }).decision, 'allow');
  assert.equal(decide('generate_image', { path: 'a.png', Path: 'b.png' }, { mode: 'bypass' }).decision, 'deny');
});

test('letters that only fold to another count as it, and a long name is cut in the reason', () => {
  assert.equal(unclearName({ ServerName: 'a', '\u017ferverName': 'b' }), '\u017ferverName');
  assert.equal(unclearName({ toolSummary: 'a', WaitMsBeforeAsync: 1, CommandLine: 'ls' }), null);
  assert.equal(unclearName(null), null);
  const long = 'x'.repeat(500);
  assert.ok((decide('run_command', { CommandLine: 'ls', [long]: 1, [long.toUpperCase()]: 2 }).reason ?? '').length < 220);
});
