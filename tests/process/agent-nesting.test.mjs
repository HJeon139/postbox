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

/** A turn that runs until it’s stopped, and says so. @param {{ stopped: boolean }} seen */
const untilStopped = (seen) => async (/** @type {any} */ c) => {
  await new Promise((_done, stop) => c.signal.addEventListener('abort', () => stop(c.signal.reason)));
  seen.stopped = true;
};

test('a room agent nested under another, and one nested under it, are stopped by that agent’s Stop, and stay', async () => {
  const r = setup();
  const scout = r.rt.createPersona({ handle: 'scout', backend: 'mock' });
  r.play.scout = [];
  const [planner, critic] = ['planner', 'critic'].map((h) => sessionFor(r, h));
  const below = r.rt.sessions.ensure(r.t.id, scout.id);
  await under(r, critic.id, planner.id);
  await under(r, below.id, critic.id);
  assert.equal(r.store.state.sessions[critic.id].under, planner.id);
  const seen = { critic: { stopped: false }, scout: { stopped: false } };
  r.play.critic.push(async (c) => {
    await untilStopped(seen.critic)(c).catch(() => (seen.critic.stopped = true));
  });
  r.play.scout.push(async (c) => {
    await untilStopped(seen.scout)(c).catch(() => (seen.scout.stopped = true));
  });
  r.rt.sendMessage(r.t.id, { text: '@critic and @scout, look' });
  await until(() => r.rt.turns.has(critic.id) && r.rt.turns.has(below.id), 'their turns');
  r.rt.requestStop(planner.id, {});
  await until(() => !r.rt.turns.has(critic.id) && !r.rt.turns.has(below.id), 'their turns to end');
  await until(() => seen.critic.stopped && seen.scout.stopped, 'both turns to be stopped, not end by themselves');
  assert.ok(r.store.state.sessions[critic.id] && r.store.state.sessions[below.id], 'both stay in the room');
  await under(r, critic.id, null);
  assert.equal(r.store.state.sessions[critic.id].under, null, 'and moves back to the top');
});

test('a Stop that answers a turn that has ended since stops nothing nested under the agent', async () => {
  const r = setup();
  const [planner, critic] = ['planner', 'critic'].map((h) => sessionFor(r, h));
  await under(r, critic.id, planner.id);
  const seen = { stopped: false };
  r.play.critic.push(async (c) => untilStopped(seen)(c).catch(() => (seen.stopped = true)));
  let release = () => {};
  r.play.planner.push(async (c) => {
    await new Promise((done) => {
      release = () => done(undefined);
    });
    c.text('done');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner go, and @critic look' });
  await until(() => r.rt.turns.has(critic.id) && r.rt.turns.has(planner.id), 'their turns');
  assert.deepEqual(r.rt.requestStop(planner.id, { turnId: 'turn_older' }), { stopped: false, ended: true });
  await sleep(60);
  assert.equal(seen.stopped, false, 'an answer about a turn that has ended stops none under it');
  release();
  r.rt.requestStop(critic.id, { jobs: 'stop' });
});

test('a Stop that asks about background jobs stops nothing nested yet, and the person’s answer reaches the nested agent', async () => {
  const r = setup();
  const [planner, critic] = ['planner', 'critic'].map((h) => sessionFor(r, h));
  await under(r, critic.id, planner.id);
  /** How each turn was stopped, as to its background jobs. @type {Map<string, string>} */
  const stops = new Map();
  const stop = r.rt.stop.bind(r.rt);
  r.rt.stop = (/** @type {string} */ id, /** @type {any} */ o) => {
    stops.set(id, o?.jobs);
    return stop(id, o);
  };
  const seen = { planner: { stopped: false }, critic: { stopped: false } };
  for (const [who, job] of /** @type {const} */ ([
    ['planner', 'j1'],
    ['critic', 'j2'],
  ]))
    r.play[who].push(async (c) => {
      c.job({ id: job, state: 'running', command: `sleep 100 # ${job}` });
      await untilStopped(seen[who])(c).catch(() => (seen[who].stopped = true));
    });
  r.rt.sendMessage(r.t.id, { text: '@planner and @critic, go' });
  await until(() => r.rt.turns.has(planner.id) && r.rt.turns.has(critic.id), 'their turns');
  const first = r.rt.requestStop(planner.id, {});
  assert.ok(first.ask, 'Stop asks about the job first');
  assert.equal(first.ask.jobs, 2, 'counting the nested agent’s, which its answer reaches too');
  assert.equal(first.ask.text, '@planner has 1 background job running, and the agents nested under it have 1 background job. Stop them too?');
  await sleep(60);
  assert.ok(r.rt.turns.has(critic.id) && !seen.critic.stopped, 'and the agent nested under it is still at work');
  r.rt.requestStop(planner.id, { jobs: 'keep', turnId: first.ask.turnId });
  await until(() => seen.critic.stopped, 'the nested agent’s turn to be stopped');
  assert.deepEqual(stops.get(critic.id), 'keep', 'stopped with the person’s answer: its job runs on');
});

test('so does one on an agent whose turn has ended but whose process runs on with a job: it asks first, then passes the answer', async () => {
  const r = setup();
  const [planner, critic] = ['planner', 'critic'].map((h) => sessionFor(r, h));
  await under(r, critic.id, planner.id);
  /** @type {Map<string, string>} */
  const stops = new Map();
  const stop = r.rt.stop.bind(r.rt);
  r.rt.stop = (/** @type {string} */ id, /** @type {any} */ o) => {
    stops.set(id, o?.jobs);
    return stop(id, o);
  };
  const seen = { stopped: false };
  r.play.critic.push(async (c) => untilStopped(seen)(c).catch(() => (seen.stopped = true)));
  r.rt.sendMessage(r.t.id, { text: '@planner and @critic, go' });
  await until(() => !r.rt.turns.has(planner.id) && r.rt.turns.has(critic.id), 'its turn to end, and the nested one’s to run');
  await sleep(60); // what its turn’s end settles has settled
  // Its CLI ran on past its turn with a job, as Claude Code’s does with a background command (live-stop.mjs).
  const job = { id: 'j1', sessionId: planner.id, turnId: 'turn_gone', state: 'running', command: 'sleep 100' };
  r.rt.sessions.update(planner.id, { jobs: [job] });
  const executionOf = r.rt.running.executionOf.bind(r.rt.running);
  // Its last turn stands for the process, as a real one’s does (prompt-asker.mjs, joinProcess): the question names it (#2846).
  const ranOn = { outlived: true, control: {}, asker: { id: 'turn_gone', sessionId: planner.id } };
  r.rt.running.executionOf = (/** @type {string} */ id) => (id === planner.id ? ranOn : executionOf(id));
  assert.ok(r.rt.requestStop(planner.id, {}).ask, 'Stop asks about the job first');
  await sleep(60);
  assert.ok(!seen.stopped, 'and the agent nested under it is still at work');
  r.rt.requestStop(planner.id, { jobs: 'keep' }); // its stand-in process has nothing to end: what matters is what reached the nested agent
  await until(() => seen.stopped, 'the nested agent’s turn to be stopped');
  assert.equal(stops.get(critic.id), 'keep');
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
  const elsewhere = r.rt.createThread({ projectId: 'p1', title: 'U', personaIds: [r.store.state.sessions[planner.id].personaId] });
  const there = r.rt.sessions.in(elsewhere.id)[0];
  await assert.rejects(under(r, critic.id, there.id), /isn’t in this conversation/);
  await assert.rejects(under(r, critic.id, /** @type {any} */ (5)), (e) => /** @type {any} */ (e).status === 400);
  assert.equal(r.store.state.sessions[planner.id].under, undefined, 'nothing moved');
  assert.equal(r.store.state.sessions[critic.id].under, planner.id, 'but the one allowed');
  for (const [mark, why] of [
    [{ queued: { at: 1 } }, /waits for a place/],
    [{ batch: { id: 'b', index: 0, tasks: 2 } }, /one of several started together/],
    [{ handed: { entry: 'en_1' } }, /answering a message for its starter/],
  ]) {
    const was = r.child().child;
    r.rt.personas.markChild(r.child().id, mark);
    await assert.rejects(under(r, child.id, null), why);
    r.store.emit('persona', { ...r.child(), child: was });
  }
  r.rt.delivery.leaving.add(child.id);
  await assert.rejects(under(r, child.id, null), /already leaving the room/);
  r.rt.delivery.leaving.delete(child.id);
  assert.ok(r.child()?.child, 'still temporary');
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
  const brief = r.store.state.sessions[se.id].brief;
  assert.match(brief, new RegExp(`The person made you, ${handle}, a room agent`));
  assert.match(brief, /Nothing commits it for you now/);
  assert.doesNotMatch(brief, /What you say last is your result/, 'no longer a temporary agent’s brief');
  assert.match(persona.description, /^Started by @planner: /);
});
