// In a real turn: a session that resumes after Postbox’s tools changed is told once (server/tools-changed.mjs).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, turnsOf, until } from './child-room.mjs';

test('in a real turn: a resumed session is told once, and the next turn isn’t', async () => {
  const r = setup();
  const se = sessionOf(r, 'planner') ?? r.rt.sessions.ensure(r.t.id, r.planner.id, {});
  r.rt.sessions.update(se.id, { backendState: { sessionId: 'from-an-older-build' } });
  const read = () => turnsOf(r, 'planner').map((x) => JSON.stringify(x.m));
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => read().length === 1 && !r.rt.turns.has(se.id), 'its first turn');
  assert.match(read()[0], /Postbox’s tools may have changed since your session started/);
  r.rt.sendMessage(r.t.id, { text: '@planner and again' });
  await until(() => read().length === 2, 'its next turn');
  assert.doesNotMatch(read()[1], /Postbox’s tools (may have )?changed/);
});
