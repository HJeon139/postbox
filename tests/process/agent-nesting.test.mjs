// Moving agents in a room’s Agents list (#2594, server/agent-nesting.mjs), through the runtime with a scripted backend and
// real git: a room agent nested under another is stopped with it and never leaves with it; a temporary agent moved to
// the top is a room agent, keeping its session and folder; and the drops that would strand an agent are refused.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { sessionRoute } from '../../server/session-routes.mjs';
import { childSession, sessionOf, setup, sleep, start, until } from './child-room.mjs';

/** A room agent’s session in the room, by its handle. @param {any} r @param {string} handle */
const sessionFor = (r, handle) => r.rt.sessions.ensure(r.t.id, Object.values(r.store.state.personas).find((/** @type {any} */ p) => p.handle === handle).id);
const under = (/** @type {any} */ r, /** @type {string} */ id, /** @type {string | null} */ to) =>
  sessionRoute(r.rt, `/api/sessions/${id}/under`, 'POST', { under: to });

test('a room agent nested under another is listed there, and that agent’s Stop stops its turn too', async () => {
  const r = setup();
  const [planner, critic] = ['planner', 'critic'].map((h) => sessionFor(r, h));
  await under(r, critic.id, planner.id);
  assert.equal(r.store.state.sessions[critic.id].under, planner.id);
  let release = () => {};
  r.play.critic.push(async (c) => {
    await new Promise((done) => {
      release = () => done(undefined);
    });
    c.text('late');
  });
  r.rt.sendMessage(r.t.id, { text: '@critic look' });
  await until(() => r.rt.turns.has(critic.id), 'its turn');
  r.rt.requestStop(planner.id, {});
  release();
  await until(() => !r.rt.turns.has(critic.id), 'its turn to stop');
  assert.ok(r.store.state.sessions[critic.id], 'it stays in the room');
  await under(r, critic.id, null);
  assert.equal(r.store.state.sessions[critic.id].under, null, 'and moves back to the top');
});

test('drops that would strand an agent, or nest it under itself, are refused with why', async () => {
  const r = setup();
  r.play.child.push(async (c) => {
    await sleep(400);
    c.text('Done.');
  });
  start(r);
  const child = await until(() => r.child() && childSession(r), 'the child');
  const planner = sessionOf(r, 'planner');
  const critic = sessionFor(r, 'critic');
  await assert.rejects(under(r, critic.id, child.id), /a temporary agent leaves the room, and critic would go with it/);
  await assert.rejects(under(r, critic.id, critic.id), /under itself/);
  await under(r, critic.id, planner.id);
  await assert.rejects(under(r, planner.id, critic.id), /which is nested under it/);
  await assert.rejects(under(r, child.id, critic.id), /stays under the agent that started it/);
  assert.equal(r.store.state.sessions[planner.id].under, undefined, 'nothing moved');
});

test('a temporary agent moved to the top is a room agent: it stays when its task ends, in its folder, and its starter is told', async () => {
  const r = setup();
  let release = () => {};
  r.play.child.push(async (c) => {
    await new Promise((done) => {
      release = () => done(undefined);
    });
    c.text('Half done.');
  });
  start(r);
  const se = await until(() => r.child() && r.turns.some((x) => x.who === 'child') && childSession(r), 'the child at work');
  const { folder, handle } = r.child();
  await under(r, se.id, null);
  release();
  await until(() => !r.rt.turns.has(se.id), 'its turn to end');
  await sleep(80);
  const persona = Object.values(r.store.state.personas).find((/** @type {any} */ p) => p.handle === handle);
  assert.equal(persona.child, undefined, 'no longer temporary');
  assert.ok(r.people().includes(handle), 'still in the room');
  assert.equal(persona.folder, folder);
  assert.ok(existsSync(folder), 'its worktree is its folder');
  const planner = sessionOf(r, 'planner');
  assert.match(r.store.state.sessions[planner.id].context.join('\n'), new RegExp(`The person made ${handle} a room agent`), 'read at its next turn');
  assert.equal(r.results().length, 0, 'and no result came');
});
