// A temporary agent named its parent with an @ in its last reply, though its brief said not to: in a paid run on
// 18 December 2026, two of three on Haiku began “@lead: …”, and each @ woke lead before the result did (#1614). A
// mention always wakes, so the brief and the task itself say the result reaches the parent by itself, unaddressed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../../server/adapters/guide.mjs';
import { entryLine } from '../../server/turn-input.mjs';
import { setup, start, turnsOf, until } from './child-room.mjs';

test('its brief and its task both say the result reaches its parent by itself, so its reply names no one', async () => {
  const r = setup();
  start(r);
  await until(() => turnsOf(r, 'child').length === 1, 'the child’s turn');
  const { c, m } = turnsOf(r, 'child')[0];
  const brief = String(Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.personaId === c.persona.id)?.brief);
  assert.match(brief, /Don’t address planner or begin with its name/);
  // The words that went with it said the opposite: “your reply reaches @planner only if you @-mention them”.
  assert.match(formatMessage(m), /reaches @planner by itself: don’t address them or @-mention them/);
  assert.doesNotMatch(formatMessage(m), /only if you @-mention/);
  // Given among agents’ messages alone, the task’s line says it too.
  const line = entryLine({ id: 'q', source: 'task', from: 'planner', text: 'Add a line', at: 0, postedSince: [] }, () => 'Add a line');
  assert.match(line, /your task \(your last reply reaches it by itself: don’t address it\)/);
  await r.gone();
});
