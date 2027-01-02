// A turn whose harness can’t start (#732): a real spawn of a CLI that’s there but can’t run (EACCES). The turn’s error,
// which a temporary agent’s parent reads as why it failed, says so in Postbox’s words and the code, never Node’s text,
// which names the CLI’s place on this computer. Kiro gets a home of the test’s own; Antigravity, whose turn start
// writes its settings, gets the real spawn error passed to the words its turn gives.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { agyStartError } from '../../server/adapters/agy-refusals.mjs';
import { ClaudeCodeAdapter } from '../../server/adapters/claude-code.mjs';
import { CodexAdapter } from '../../server/adapters/codex.mjs';
import { KiroCliAdapter } from '../../server/adapters/kiro-cli.mjs';
import { tempDir } from '../temp-dirs.mjs';

const asRoot = process.getuid?.() === 0; // root runs a file at mode 644
const skip = asRoot || process.platform === 'win32';

/** A CLI that’s there but can’t run, in a folder of its own. @param {string} name */
function stuck(name) {
  const dir = tempDir('pb-start-bin-');
  const bin = join(dir, name);
  writeFileSync(bin, '#!/bin/sh\nexit 1\n');
  chmodSync(bin, 0o644);
  return { dir, bin };
}

/** A turn context with what a turn start reads, its agent in a folder of the test’s own. */
function ctxFor(handle) {
  const abort = new AbortController();
  return {
    abort,
    signal: abort.signal,
    mcpUrl: 'http://127.0.0.1:1/mcp?session=se_1',
    persona: {
      handle,
      model: 'a-model-1',
      permissionMode: 'ask',
      usesHostSetup: false,
      folder: tempDir('pb-start-folder-'),
      tools: [],
      description: '',
      instructions: '',
    },
    project: null,
    handles: [handle],
    state: {},
    saveState: () => {},
    pathOf: () => null,
    text: () => {},
    activity: () => {},
    status: () => {},
    reported: () => {},
    compaction: () => {},
    denied: () => {},
  };
}

/** The turn’s error, from a real start of `adapter`. */
async function started(adapter, handle) {
  const err = await adapter.deliver({ id: 'se_1' }, { kind: 'user', text: 'Say hello.' }, ctxFor(handle)).then(
    () => null,
    (e) => e,
  );
  assert.ok(err, 'the turn failed');
  return String(err.userMessage ?? err.message);
}

test('#732: a Claude Code turn whose CLI can’t run says so by the code, not with the CLI’s place', { skip }, async () => {
  const { dir, bin } = stuck('claude');
  const said = await started(new ClaudeCodeAdapter({ bin, workRoot: tempDir('pb-start-work-') }), 'coder');
  assert.ok(!said.includes(dir), `no path of this computer: ${said}`);
  assert.equal(said, 'Claude Code couldn’t start: EACCES. Check that it’s installed and that you can run it, or set POSTBOX_CLAUDE_BIN.');
});

test('#732: a Codex turn whose CLI can’t run says so by the code, not with the CLI’s place', { skip }, async () => {
  const { dir, bin } = stuck('codex');
  const said = await started(new CodexAdapter({ bin, workRoot: tempDir('pb-start-work-') }), 'gpt');
  assert.ok(!said.includes(dir), `no path of this computer: ${said}`);
  assert.equal(said, 'Codex couldn’t start: EACCES. Check that it’s installed and that you can run it, or set POSTBOX_CODEX_BIN.');
});

test('#732: a Kiro turn whose CLI can’t run says so by the code, not with the CLI’s place', { skip }, async () => {
  const { dir, bin } = stuck('kiro-cli');
  const home = tempDir('pb-start-kiro-home-');
  const adapter = new KiroCliAdapter({ bin, workRoot: tempDir('pb-start-work-'), isolatedHome: home, env: { ...process.env, KIRO_HOME: home } });
  const said = await started(adapter, 'kiro');
  assert.ok(!said.includes(dir), `no path of this computer: ${said}`);
  assert.equal(said, 'The Kiro CLI couldn’t start: EACCES. Check that it’s installed and that you can run it, or set POSTBOX_KIRO_BIN.');
});

test('#732: an Antigravity turn whose CLI can’t run says so by the code, not with the CLI’s place', { skip }, async () => {
  const { dir, bin } = stuck('agy');
  const e = await new Promise((resolve) => {
    const child = spawn(bin, ['--print=hi'], { stdio: 'ignore' });
    child.once('error', resolve);
    child.once('exit', () => resolve(null));
  });
  assert.equal(/** @type {any} */ (e)?.code, 'EACCES', 'the real spawn failed');
  const said = agyStartError(e, 'hi').message;
  assert.ok(!said.includes(dir), `no path of this computer: ${said}`);
  assert.equal(said, 'The Antigravity CLI couldn’t start: EACCES. Check that it’s installed and that you can run it, or set POSTBOX_AGY_BIN.');
});
