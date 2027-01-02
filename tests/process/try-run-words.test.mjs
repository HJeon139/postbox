// An advisor’s or a “Try it” call whose harness can’t start (#732): a real spawn of a CLI that isn’t executable, and a
// real Kiro home that can’t be written. What the agent reads says so in Postbox’s words and the error’s code, never
// Node’s text, which names the CLI’s or the Kiro home’s place on this computer.

import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { AdapterRegistry } from '../../server/adapters/adapter.mjs';
import { ClaudeCodeAdapter } from '../../server/adapters/claude-code.mjs';
import { tryClaude } from '../../server/adapters/claude-try.mjs';
import { KiroCliAdapter } from '../../server/adapters/kiro-cli.mjs';
import { tryKiro } from '../../server/adapters/kiro-try.mjs';
import { ModelTries } from '../../server/model-try.mjs';
import { tempDir } from '../temp-dirs.mjs';

const asRoot = process.getuid?.() === 0; // root runs a file at mode 644, and writes in a read-only folder

/** The advisor’s ask of `adapter`, as server/child-advisor.mjs makes it, and the why it gives the agent. */
async function ask(adapter, tries, backend) {
  const registry = new AdapterRegistry().register(Object.assign(adapter, { tryModel: (m, on) => tries(adapter, m, on) }));
  const models = new ModelTries({ adapters: registry, runs: /** @type {any} */ ({}), dataDir: tempDir('pb-try-data-') });
  return models.ask(backend, null, 'a-model-1', { prompt: 'Is this a good plan?', effort: 'high' }, AbortSignal.timeout(20_000));
}

test('#732: an advisor whose CLI can’t run says so by the code, not with the CLI’s place', { skip: asRoot }, async () => {
  const dir = tempDir('pb-try-bin-');
  const bin = join(dir, 'claude');
  writeFileSync(bin, '#!/bin/sh\necho hi\n');
  chmodSync(bin, 0o644); // there, but not executable: EACCES
  const got = await ask(new ClaudeCodeAdapter({ bin, workRoot: tempDir('pb-try-work-') }), tryClaude, 'claude-code');
  assert.equal(got.text, undefined);
  assert.ok(!got.why.includes(dir), `no path of this computer: ${got.why}`);
  assert.equal(got.why, 'Claude Code couldn’t start: EACCES. Check that it’s installed and that you can run it.');
});

test('#732: an advisor on Kiro whose home can’t be written says so by the code, not with the home’s place', { skip: asRoot }, async () => {
  const home = tempDir('pb-try-kiro-home-');
  mkdirSync(home, { recursive: true });
  chmodSync(home, 0o500);
  try {
    // Never the real kiro-cli, nor the person’s own Kiro home: a CLI that can’t run, and a home of the test’s own.
    const bin = join(tempDir('pb-try-bin-'), 'kiro-cli');
    writeFileSync(bin, '#!/bin/sh\nexit 1\n');
    chmodSync(bin, 0o644);
    const env = { ...process.env, KIRO_HOME: home };
    const adapter = new KiroCliAdapter({ bin, env, workRoot: tempDir('pb-try-work-'), isolatedHome: home });
    const got = await ask(adapter, tryKiro, 'kiro-cli');
    assert.equal(got.text, undefined);
    assert.ok(!got.why.includes(home), `no path of this computer: ${got.why}`);
    assert.equal(got.why, 'Postbox couldn’t write the Kiro agent file for this turn: EACCES. Check that you can write to the Kiro home folder.');
  } finally {
    chmodSync(home, 0o700);
  }
});
