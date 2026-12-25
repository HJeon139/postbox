// What a temporary agent made a room agent says of itself (#2594, server/agent-nesting.mjs): who started it, and of
// whom it’s a copy, in plain words.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { promotedDescription } from '../server/agent-nesting.mjs';

test('a promoted agent says who started it, and a copy of its own starter says it’s a copy of itself', () => {
  assert.equal(promotedDescription('Working for @lead: Review the design'), 'Started by @lead: Review the design');
  assert.equal(promotedDescription('A copy of @lead, working for @lead: Review it'), 'Started by @lead, as a copy of itself: Review it');
  assert.equal(promotedDescription('A copy of @critic, working for @lead: Review it'), 'Started by @lead, as a copy of @critic: Review it');
  assert.equal(promotedDescription(undefined), '');
});
