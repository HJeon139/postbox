// The live harness checks’ Postbox starts in their own process (tools/harness/room.mjs), so the guard goes on that
// process’s environment (#2748). A real Postbox on a temp folder, with no harness: nothing here runs an agent.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openRoom } from '../../tools/harness/room.mjs';
import { tempDir } from '../temp-dirs.mjs';
import { freeHighPort } from './free-port.mjs';

test('#2748 a harness check’s room opens with the guard on its process', async () => {
  process.env.POSTBOX_BACKENDS = 'mock';
  process.env.MADE_UP_2748_TOKEN = 'made-up';
  process.env.SSH_AUTH_SOCK = '/nonexistent/made-up-2748-agent.sock';
  const room = await openRoom({ harness: 'claude-code', model: 'haiku', port: await freeHighPort(), dir: tempDir('postbox-harness-guard-') });
  try {
    assert.ok(!('MADE_UP_2748_TOKEN' in process.env));
    assert.equal(process.env.SSH_AUTH_SOCK, '');
    assert.ok(process.env.POSTBOX_CLAUDE_RECORD, 'the harness’s stream is still recorded');
  } finally {
    await room.close();
  }
});
