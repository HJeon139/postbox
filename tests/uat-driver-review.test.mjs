// How the UAT’s tester answers a review: what it’s told it can do (tools/uat/tester.mjs), and how the driver does it on the
// page, as a person does (tools/uat/driver-review.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseScenario } from '../tools/uat/scenario.mjs';
import { SCHEMA, systemPrompt } from '../tools/uat/tester.mjs';

test('the tester can answer a review, and is told to clear what waits on it before moving on', () => {
  const action = SCHEMA.properties.action.properties;
  assert.ok(action.type.enum.includes('review'));
  assert.deepEqual(action.verdict.enum, ['approve', 'request_changes', 'comment']);
  assert.deepEqual(action.comments.items.required, ['line', 'text']);
  // And open a persona’s settings, and its permissions panel, which the mixed-room run couldn’t reach.
  assert.ok(action.type.enum.includes('settings'));
  assert.ok(action.type.enum.includes('send_then_stop'));
  assert.equal(action.permissions.type, 'boolean');
  const prompt = systemPrompt({ scenario: parseScenario('# T\n- persona: someone\n\n## Phase 1: x\n\ny\n'), issues: [] });
  assert.match(prompt, /review \{item, verdict, comments\}/);
  assert.match(prompt, /request changes, with at least one comment on a line/);
  assert.match(prompt, /Answer them before you move to the next phase or finish/);
  assert.match(prompt, /settings \{target, permissions\?\}/);
  assert.match(prompt, /send_then_stop \{text, seconds\?\}/);
});
