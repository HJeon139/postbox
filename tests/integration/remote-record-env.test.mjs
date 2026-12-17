import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { test } from 'node:test';
import { folder, HARNESS, makeHost, NO_UNIX, startRunner, writeTurn } from './host.mjs';

test('the remote runner keeps recording settings out of its harness environment', { skip: NO_UNIX, timeout: 15000 }, async () => {
  const h = makeHost();
  try {
    h.env.POSTBOX_CODEX_RECORD = 'record';
    h.env.POSTBOX_UAT_RECORD = 'record';
    const dir = writeTurn(h, {
      argv: [HARNESS, 'env:POSTBOX_CODEX_RECORD', 'env:POSTBOX_UAT_RECORD', 'env:POSTBOX_CLAUDE_RECORD', 'env:POSTBOX_TEST_KEEP'],
      env: { POSTBOX_CLAUDE_RECORD: 'record', POSTBOX_TEST_KEEP: 'kept' },
    });
    const result = await startRunner(h).done;
    assert.equal(result.code, 0);
    assert.equal(folder(dir).files['out.jsonl'].text, 'POSTBOX_CODEX_RECORD=\nPOSTBOX_UAT_RECORD=\nPOSTBOX_CLAUDE_RECORD=\nPOSTBOX_TEST_KEEP=kept\n');
  } finally {
    rmSync(h.home, { recursive: true, force: true });
  }
});
