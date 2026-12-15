// Antigravity’s hook reads a call’s relative paths from the call’s own `cwd`, where the agent’s commands run
// (tests/fixtures/antigravity-cli/hook-event.json), so its folder’s files are its own and everything else asks.

import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { runAgyHook } from '../server/adapters/agy-hook.mjs';
import { tempDir } from './temp-dirs.mjs';

/** The hook’s word on a call in Auto with no tools on, or `asked` when it went on to the person. */
async function decide(name, args) {
  const ws = join(tempDir('pb-agy-cwd-'), 'a', 'b', 'c', 'ws');
  const hookFolder = join(ws, '.agents', 'plugins', 'postbox');
  mkdirSync(hookFolder, { recursive: true });
  let asked = false;
  const out = await runAgyHook(JSON.stringify({ conversationId: 'c1234567', stepIdx: 1, cwd: ws, toolCall: { name, args } }), {
    cwd: hookFolder,
    env: { POSTBOX_AGY_MODE: 'auto', POSTBOX_AGY_FOLDERS: JSON.stringify([ws]), POSTBOX_AGY_TOOLS: '[]', POSTBOX_MCP_URL: 'http://127.0.0.1:1/mcp' },
    fetchImpl: async () => {
      asked = true;
      throw new Error('asked');
    },
  });
  return asked ? 'asked' : out.decision;
}

/** A routine command, a read and a write of one path. */
const each = (path) =>
  Promise.all([decide('run_command', { CommandLine: `cat ${path}` }), decide('read_file', { Path: path }), decide('write_to_file', { TargetFile: path })]);

test('a relative path in the agent’s folder needs no card', async () => {
  for (const path of ['notes.txt', 'src/notes.txt']) assert.deepEqual(await each(path), ['allow', 'allow', 'allow'], path);
});

test('a relative path outside the agent’s folder asks', async () => {
  for (let up = 1; up <= 5; up++) {
    const path = `${'../'.repeat(up)}notes.txt`;
    assert.deepEqual(await each(path), ['asked', 'asked', 'asked'], path);
  }
});
