// A conversation agy no longer has (#2318): since 1.5.20 it ends the run before any init (recorded on 1.5.31), where an
// older agy started a new one in its place (tests/antigravity-cli.test.mjs). The turn starts over either way.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAgyMapper } from '../server/adapters/antigravity-cli.mjs';

const id = '00000000-0000-4000-8000-000000000001';
/** The one line agy printed, exit 1, for --conversation with an id it doesn’t have. */
const line = { event: 'result', result: { conversation_id: id, status: 'ERROR', response: '', error: `conversation "${id}" not found`, num_turns: 0 } };
const ctx = () => ({ persona: { model: 'gemini-4-hydrogen-low' }, text() {}, status() {}, activity() {}, reported() {}, saveState() {}, state: {} });

test('#2318 agy ending the run because the conversation is gone reads as a missing session, not a failed turn', () => {
  const m = createAgyMapper(ctx(), { resumed: id });
  m.push(line);
  assert.equal(m.missingSession, true);
  assert.equal(m.error, null);
});

test('#2318 the same words on a turn that resumed nothing stay its error', () => {
  const m = createAgyMapper(ctx());
  m.push(line);
  assert.equal(m.missingSession, false);
  assert.match(m.error ?? '', /conversation/);
});
