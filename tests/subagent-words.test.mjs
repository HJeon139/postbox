import assert from 'node:assert/strict';
import { test } from 'node:test';
import { subagentOf, UNNAMED } from '../shared/subagent-words.mjs';

test('a card names the subagent that asks, and doesn’t say “a subagent” of one whose name isn’t known', () => {
  assert.equal(subagentOf('coder', 'Explore'), 'coder’s subagent (Explore)');
  assert.equal(subagentOf('@coder', UNNAMED), '@coder’s subagent');
});
