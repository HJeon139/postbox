// #2147: an owner-run guide check requires both a supported backend and an explicit model before it can spend usage.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

for (const args of [[], ['kiro-cli'], ['codex', '--model', 'auto']]) {
  test(`live guide check refuses incomplete or unsupported arguments: ${args.join(' ') || 'none'}`, () => {
    const ran = spawnSync(process.execPath, ['tools/backend-conformance.mjs', '--live', ...args], { encoding: 'utf8', timeout: 10000 });
    assert.equal(ran.status, 2);
    assert.match(ran.stderr, /spends two model turns/);
    assert.equal(ran.stdout, '');
  });
}
