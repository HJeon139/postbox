// #2506: which Codex an advisor’s ask trusts to isolate its thread, read from initialize’s userAgent before thread/start.
// Codex writes “<originator>/<version> (<os> <os version>; <arch>) <terminal>” (codex-rs default_client.rs), and the
// originator can come from the environment, slash and all.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cannotIsolate, codexVersion } from '../server/adapters/codex-try.mjs';

const ua = (/** @type {string} */ product) => `${product} (Mac OS 27.2.1; arm64) unknown (postbox; 0.2.0)`;

test('the version is the one just before the OS field, even when the originator holds a slash', () => {
  assert.equal(codexVersion(ua('postbox/0.179.0')), '0.179.0', 'as Codex 0.179.0 answers');
  assert.equal(codexVersion(ua('my/org/0.178.0')), '0.178.0', 'an originator with a slash');
  assert.equal(codexVersion(ua('evil/0.180.0 x/0.178.0')), '0.178.0', 'a version-like originator isn’t read as the build');
  assert.equal(codexVersion(ua('postbox/0.179.0-alpha.1')), '0.179.0-alpha.1', 'a prerelease keeps its suffix');
});

test('a terminal with a version, before Postbox’s own client, isn’t a second OS field', () => {
  // Codex 0.179 started from iTerm or VS Code’s terminal; Codex appends the client Postbox named at initialize.
  assert.equal(codexVersion('postbox/0.179.0 (Mac OS 26.6.2; arm64) iTerm.app/3.5.10 (postbox; 0.2.0)'), '0.179.0');
  assert.equal(codexVersion('postbox/0.179.0 (Mac OS 26.6.2; arm64) vscode/1.96.2 (postbox; 0.2.0)'), '0.179.0');
  assert.equal(codexVersion('postbox/0.179.0 (Mac OS 26.6.2; arm64) Apple_Terminal/470.2 (postbox; 0.2.0)'), '0.179.0');
  // An originator with an OS-shaped fragment of its own is still two fields, and refused.
  assert.equal(codexVersion('x/0.180.0 (a; b) y/0.178.0 (Mac OS 26.6.2; arm64) iTerm.app/3.5.10 (postbox; 0.2.0)'), null);
});

test('a userAgent with no OS field, or two, isn’t read', () => {
  assert.equal(codexVersion('postbox/0.179.0'), null);
  assert.equal(codexVersion(undefined), null);
  assert.equal(codexVersion('a/0.180.0 (x; y) b/0.178.0 (Mac OS 27.2.1; arm64)'), null, 'ambiguous');
});

test('only 0.179.0 or later, and no prerelease of 0.179.0 or earlier, is trusted to isolate', () => {
  for (const product of ['postbox/0.179.0', 'postbox/0.180.2', 'postbox/1.0.0', 'postbox/0.180.0-alpha.1', 'my/org/0.179.0'])
    assert.equal(cannotIsolate({ userAgent: ua(product) }), null, product);
  for (const product of ['postbox/0.178.0', 'postbox/0.179.0-alpha.1', 'postbox/0.178.9-beta', 'my/org/0.178.0'])
    assert.match(String(cannotIsolate({ userAgent: ua(product) })), /Update the Codex CLI to 0\.179\.0 or later/, product);
  assert.match(String(cannotIsolate({ userAgent: 'postbox/0.179.0' })), /whose version it didn’t say/, 'no OS field');
});
