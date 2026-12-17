import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentEnv } from '../shared/agent-env.mjs';

test('agent environments omit Postbox recording settings without changing their source', () => {
  const source = {
    POSTBOX_CODEX_RECORD: '/codex',
    POSTBOX_CLAUDE_RECORD: '/claude',
    POSTBOX_KIRO_RECORD: '/kiro',
    POSTBOX_AGY_RECORD: '/agy',
    POSTBOX_UAT_RECORD: '1',
    PATH: '/bin',
  };
  assert.deepEqual(agentEnv(source), { PATH: '/bin' });
  assert.equal(source.POSTBOX_CODEX_RECORD, '/codex');
});
