// The Antigravity CLI backend’s capabilities, moved out of tests/antigravity-cli.test.mjs, which is at its length ceiling.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AGY_REMOTE } from '../server/adapters/agy-remote.mjs';
import { AGY_CAPABILITIES, AntigravityCliAdapter } from '../server/adapters/antigravity-cli.mjs';
import { AGY_DEFAULT_MODEL } from '../shared/agent-facts.mjs';

test('the capabilities: resumes, can’t fork, reads no Claude Code rules, can’t deny tools or isolate, loads only Postbox’s skills, prefers Gemini, asks through permission_prompt from its hook', () => {
  assert.deepEqual(
    { ...AGY_CAPABILITIES },
    {
      resume: true,
      fork: false,
      permissions: 'none',
      tools: 'none',
      isolation: false,
      skills: 'postbox',
      preferModel: { id: AGY_DEFAULT_MODEL, prefix: 'gemini-' },
      promptTool: true,
      promptHook: true,
      remote: AGY_REMOTE,
    },
  );
  const a = new AntigravityCliAdapter({ workRoot: '/tmp/x', models: ['gemini-3.8-flash-high'] });
  assert.deepEqual(a.capabilities.models, ['gemini-3.8-flash-high']);
  assert.equal(new AntigravityCliAdapter({ workRoot: '/tmp/x' }).capabilities.models, undefined);
  assert.deepEqual([AGY_REMOTE.stdin, AGY_REMOTE.server, AGY_REMOTE.work], ['file', 'plugin', 'open-tool-call'], 'how it runs on a host (#2315)');
});
