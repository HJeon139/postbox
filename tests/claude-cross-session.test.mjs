// #2056: every Claude Code turn Postbox runs, here or on a host, and every model listing refuses messages from other
// sessions on the machine (crossSessionInbound: "refuse", the docs’ cross-session messaging page), so the room stays
// the one way into an agent.
// Set in the --settings flag layer, it holds over the person’s user settings; only managed settings rank above it.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ClaudeCodeAdapter, claudeArgs } from '../server/adapters/claude-code.mjs';
import { LISTING_SETTINGS } from '../server/remote/host/harness-models.mjs';
import { dropSessionCredentials } from '../shared/claude-inbound.mjs';
import { argOf, forbidden, remoteCtx, starts } from './claude-code-remote-fixture.mjs';
import { createFakeDaemon, fixtureLines } from './fake-daemon.mjs';

const settingsOf = (/** @type {string[]} */ argv) => JSON.parse(argOf(argv, '--settings'));

for (const permissionMode of ['auto', 'ask', 'acceptEdits', 'bypass'])
  for (const usesHostSetup of [true, false])
    test(`#2056 a turn refuses other sessions’ messages: ${permissionMode}, ${usesHostSetup ? 'the person’s setup' : 'Isolated'}`, () => {
      const persona = { handle: 'ada', model: 'mock', permissionMode, usesHostSetup };
      const argv = claudeArgs({ persona, sessionId: 's', resume: false, mcpUrl: 'http://x/mcp', guide: 'g' });
      assert.equal(settingsOf(argv).crossSessionInbound, 'refuse');
    });

test('#2056 a turn on a host refuses other sessions’ messages, in the command line the daemon runs', async () => {
  const d = createFakeDaemon({ lines: fixtureLines('block') });
  const adapter = new ClaudeCodeAdapter({ bin: 'claude', workRoot: '/tmp/pb-test-work', ...forbidden() });
  await adapter.deliver({}, { kind: 'user', text: 'Tea or coffee?' }, remoteCtx(d));
  const [start] = starts(d);
  assert.equal(settingsOf(start.argv).crossSessionInbound, 'refuse');
});

test('#2056 a model listing, here or on a host, refuses other sessions’ messages too', () => {
  assert.equal(LISTING_SETTINGS.crossSessionInbound, 'refuse');
});

test('#2056 the messaging socket and token of the session Postbox was started from are dropped, and nothing else', () => {
  const env = { CLAUDE_CODE_MESSAGING_SOCKET: '/tmp/s.sock', CLAUDE_CODE_MESSAGING_TOKEN: 't', PATH: '/bin' };
  dropSessionCredentials(env);
  assert.deepEqual(env, { PATH: '/bin' });
});

test('#2056 the server drops them as it starts, before any agent can inherit them', () => {
  const index = readFileSync(new URL('../server/index.mjs', import.meta.url), 'utf8');
  assert.match(index, /\n {2}dropSessionCredentials\(\);/);
});
