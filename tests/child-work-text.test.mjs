// Whose uncommitted work a temporary agent’s branch starts from, in its result (#2594; designs/architecture/child-sessions.md,
// “A child that stays”): its starter’s, which is “your” to the starter, and named when the agent above reads it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workText } from '../server/child-work-text.mjs';

const left = { branch: 'postbox/tidy-grove', files: ['a.txt'], more: 0 };
const place = { repo: '/tmp/repo', base: 'abc123', branch: 'postbox/tidy-grove' };

test('to its starter, the branch starts from “your” uncommitted work', () => {
  assert.match(workText(left, place), /it starts from a commit of your uncommitted work\./);
});

test('to the agent above a starter that left, it names that starter’s', () => {
  const text = workText(left, place, null, 'warm-tulip');
  assert.match(text, /it starts from a commit of warm-tulip’s uncommitted work\./);
  assert.doesNotMatch(text, /your uncommitted work/);
});
