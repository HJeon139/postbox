// A temporary agent named its parent with an @ in its last reply, though its brief said not to: in a paid run on
// 18 December 2026, two of three on Haiku began “@lead: …”, and each @ woke lead before the result did (#1614). A
// mention always wakes, so the brief and the task itself say the result reaches the parent by itself, unaddressed.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../../server/adapters/guide.mjs';
import { messageOf } from '../../server/turns.mjs';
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
  await r.gone();
});

test('a message from its parent with its task says the same, and another agent’s still asks for an @', async () => {
  // A parent that @-mentions its child as it starts it, or wakes one waiting for a place, wrote again: in the same turn
  // as the task, that message was wrapped as “reaches @planner only if you @-mention them” (the review of #2477).
  const r = setup();
  let go = () => {};
  r.play.child.push(
    (/** @type {any} */ c) =>
      new Promise((done) => {
        go = () => done(c.text('Done.'));
      }),
  );
  start(r);
  await until(() => turnsOf(r, 'child').length === 1, 'its turn');
  const se = /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.personaId === r.child().id));
  const { m } = turnsOf(r, 'child')[0];
  const entry = (/** @type {string} */ from) => ({
    sessionId: se.id,
    threadId: r.child().child.topicId,
    source: 'mention',
    from,
    itemId: m.itemId,
    postedSince: [],
  });
  assert.match(formatMessage(messageOf(r.rt, entry('planner'))), /^\[Postbox\] @planner, who gave you your task, wrote to you\. .*reaches @planner by itself/);
  assert.match(formatMessage(messageOf(r.rt, entry('critic'))), /@critic wrote to you\..*only if you @-mention them/s);
  go();
  await r.gone();
});
