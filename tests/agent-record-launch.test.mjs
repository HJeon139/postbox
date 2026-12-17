import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { ClaudeCodeAdapter } from '../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../server/adapters/codex.mjs';
import { tempDir } from './temp-dirs.mjs';

const recording = ['POSTBOX_CLAUDE_RECORD', 'POSTBOX_CODEX_RECORD', 'POSTBOX_KIRO_RECORD', 'POSTBOX_AGY_RECORD', 'POSTBOX_UAT_RECORD'];

for (const harness of ['claude', 'codex', 'antigravity']) {
  test(`${harness} does not pass recording settings to the launched agent`, async () => {
    const root = tempDir('pb-record-launch-');
    let launched;
    const spawnImpl = (_bin, _args, options) => {
      launched = options.env;
      throw new Error('test launch');
    };
    const env = { ...process.env, ...Object.fromEntries(recording.map((key) => [key, 'record'])), POSTBOX_TEST_KEEP: 'kept' };
    const previous = { ...process.env };
    for (const key of recording) process.env[key] = 'record';
    process.env.POSTBOX_TEST_KEEP = env.POSTBOX_TEST_KEEP;
    try {
      const options = { workRoot: join(root, 'worktrees'), spawnImpl };
      let adapter;
      if (harness === 'claude') adapter = new ClaudeCodeAdapter(options);
      else if (harness === 'codex') adapter = new CodexAdapter(options);
      else adapter = new AntigravityCliAdapter({ ...options, settingsFile: join(root, 'settings.json'), env });
      const ctx = {
        persona: { handle: 'tester', folder: root, permissionMode: 'ask', tools: [] },
        project: null,
        handles: ['tester'],
        state: {},
        signal: new AbortController().signal,
        mcpUrl: 'http://127.0.0.1:1/mcp?session=test',
        pathOf: () => null,
        text: () => {},
        activity: () => {},
        status: () => {},
        saveState: () => {},
      };
      await assert.rejects(adapter.deliver({}, { kind: 'user', text: 'hello' }, ctx));
      assert.ok(launched, 'the harness was launched');
      for (const key of recording) assert.equal(launched[key], undefined, key);
      assert.equal(launched.POSTBOX_TEST_KEEP, 'kept');
    } finally {
      for (const key of [...recording, 'POSTBOX_TEST_KEEP']) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    }
  });
}
