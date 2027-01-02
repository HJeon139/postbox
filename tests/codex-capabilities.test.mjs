// The Codex backend’s capabilities.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CODEX_CAPABILITIES } from '../server/adapters/codex.mjs';

test('Codex reports the capabilities its app-server implements, and that it loads only Postbox’s skills', () => {
  assert.deepEqual(CODEX_CAPABILITIES, {
    resume: true,
    fork: true,
    // A command its turn leaves running keeps its app-server up, on this computer (#1614).
    liveProcess: true,
    permissions: 'none',
    tools: 'none',
    isolation: false,
    promptTool: false,
    // A review’s pictures go in as localImage inputs of the turn (#2581).
    promptImages: 'paths',
    images: true,
    scriptsTools: true,
    skills: 'postbox',
    remote: { stdin: 'held', env: [], server: 'codex-config', work: 'model-checks', signInError: null },
  });
});
