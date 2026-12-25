// What a temporary agent made a room agent says of itself (#2594, server/agent-nesting.mjs): who started it, and of
// whom it’s a copy, in plain words; and the jobs of the agents nested under one, which its Stop asks about.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nestedJobs, promotedDescription } from '../server/agent-nesting.mjs';

test('a promoted agent says who started it, and a copy of its own starter says it’s a copy of itself', () => {
  assert.equal(promotedDescription('Working for @lead: Review the design'), 'Started by @lead: Review the design');
  assert.equal(promotedDescription('A copy of @lead, working for @lead: Review it'), 'Started by @lead, as a copy of itself: Review it');
  assert.equal(promotedDescription('A copy of @critic, working for @lead: Review it'), 'Started by @lead, as a copy of @critic: Review it');
  assert.equal(promotedDescription(undefined), '');
});

test('the jobs a Stop asks about count those of agents nested at any depth under it, not its own or others’', () => {
  const sessions = { a: { id: 'a' }, b: { id: 'b', under: 'a' }, c: { id: 'c', under: 'b' }, d: { id: 'd' } };
  const rt = { store: { pending: { sessions: () => sessions } } };
  const jobs = /** @type {Record<string, number>} */ ({ a: 100, b: 1, c: 2, d: 50 });
  assert.equal(
    nestedJobs(rt, 'a', (id) => jobs[id]),
    3,
  );
});
