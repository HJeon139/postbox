// Moved from tests/agy-auto.test.mjs, at its size limit (designs/architecture/code-size.md, “Module and function
// size”): the flags an Antigravity turn runs with in each permission mode, with and without its hook confirmed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agyArgs, modeArgs } from '../server/adapters/antigravity-cli.mjs';

test('modeArgs: Auto, Ask me and Accept edits run under the hook when it’s confirmed, and their own flags when it isn’t', () => {
  const cases = {
    auto: [['--mode', 'auto'], ['--dangerously-skip-permissions']],
    ask: [[], ['--dangerously-skip-permissions']],
    acceptEdits: [['--mode', 'accept-edits'], ['--dangerously-skip-permissions']],
    bypass: [['--dangerously-skip-permissions'], ['--dangerously-skip-permissions']],
  };
  for (const [mode, [without, withHook]] of Object.entries(cases)) {
    assert.deepEqual(modeArgs({ permissionMode: mode }), without, mode);
    assert.deepEqual(modeArgs({ permissionMode: mode }, { hookConfirmed: true }), withHook, mode);
    const args = agyArgs({ persona: { permissionMode: mode }, model: 'gemini-3.8-flash-high', effort: null, prompt: 'hi', hookConfirmed: true });
    assert.ok(args.includes('--dangerously-skip-permissions') && !args.includes('--mode'), mode);
  }
});
