// A temporary agent that stays after its result (#2594, server/child-stay.mjs), through the runtime with a scripted backend
// and real git: its result wakes its parent once, it answers mentions with what it knows, and it leaves when it’s ended or
// has had no turn for a day.

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { placeAgent } from '../../server/agent-nesting.mjs';
import { armIdle, IDLE_MS, idleArmed } from '../../server/child-stay.mjs';
import { childSession, setup, sleep, start, until } from './child-room.mjs';

/** A staying child that has given its result, and its parent’s turn for it. @param {any} r */
async function stayed(r) {
  const said = start(r, 'Review the design, then stay for questions', { stay: true });
  await until(() => r.line()?.state === 'stays', 'its line to say it stays');
  await until(() => r.results().length === 1, 'the result');
  return { said, name: r.child().handle, se: childSession(r) };
}

test('a staying child gives its result once, and stays in the room with its session and folder', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('The design holds.'));
  const { said, name, se } = await stayed(r);
  assert.match(said.message, /It stays in the room after its result/);
  assert.match(r.results()[0], /finished the task you gave it, and stays in the room/);
  assert.match(r.results()[0], /The design holds\./);
  await sleep(60);
  assert.ok(r.people().includes(name), 'it is still in the room');
  assert.ok(existsSync(r.child().folder), 'with its folder');
  assert.match(se.brief, /After your result you stay in the room/);
  assert.equal(r.results().length, 1, 'once');
});

test('anyone’s mention wakes it for a follow-up, and its parent hears nothing of it', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Reviewed.'));
  const { name } = await stayed(r);
  r.play.child.push(async (c) => c.text('About three days.'));
  r.rt.sendMessage(r.t.id, { text: `@${name} how long would it take?` });
  await until(() => r.turns.filter((x) => x.who === 'child').length === 2, 'its second turn');
  await sleep(60);
  assert.ok(r.child(), 'it stays after that too');
  assert.equal(r.results().length, 1, 'no second result');
});

test('stop_agent ends it, and its parent is told without being woken, since it changed nothing', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Reviewed.'));
  await stayed(r);
  /** @type {any} */
  let ended;
  r.play.planner.push(async (c) => {
    ended = await c.tools.stop_agent({ name: r.child().handle });
    c.text('Ended it.');
  });
  r.rt.sendMessage(r.t.id, { text: '@planner we’re done with it' });
  await r.gone();
  assert.equal(ended.ok, true);
  assert.equal(r.line().state, 'stopped');
  const planner = Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner');
  const notice = () => r.rt.delivery.inbox(planner.id).find((/** @type {any} */ e) => /You ended/.test(e.text ?? ''));
  assert.equal((await until(notice, 'its parent to hear')).source, 'notice', 'read at its next turn, not a wake');
});

test('after a day with no turn it leaves, and its line and its parent say so', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Reviewed.'));
  const { se } = await stayed(r);
  r.rt.personas.markChild(r.child().id, { idleSince: Date.now() - IDLE_MS - 1 });
  armIdle(r.rt, se.id);
  await r.gone();
  assert.equal(r.line().state, 'idle');
  const planner = Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === 'planner');
  await until(() => r.rt.delivery.inbox(planner.id).some((/** @type {any} */ e) => /had no turn for a day/.test(e.text ?? '')), 'its parent to hear');
});

test('a turn of its own that the person stops ends the turn, not the agent', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Reviewed.'));
  const { name, se } = await stayed(r);
  let release = () => {};
  r.play.child.push(async (c) => {
    await new Promise((done) => {
      release = () => done(undefined);
    });
    c.text('late');
  });
  r.rt.sendMessage(r.t.id, { text: `@${name} one more` });
  await until(() => r.rt.turns.has(se.id), 'its turn');
  r.rt.stop(se.id, { by: 'you' });
  release();
  await until(() => !r.rt.turns.has(se.id), 'its turn to stop');
  await sleep(60);
  assert.ok(r.child(), 'it stays');
});

test('stay takes one task of the agent’s own, not a batch or a handed message', async () => {
  const r = setup();
  const said = start(r, '', { task: undefined, tasks: ['a', 'b'], stay: true });
  await until(() => said.ok === false, 'the refusal');
  assert.match(said.message, /`stay` takes one `task`/);
  const other = start(r, 'Answer it', { message: 'en_1', stay: true });
  await until(() => other.ok === false, 'the second refusal');
  assert.match(other.message, /`stay` takes a task of your own/);
  assert.equal(r.child(), undefined, 'and nothing started');
});

test('made a room agent while it stays idle, it has no idle end and no stay left', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Reviewed.'));
  const { se } = await stayed(r);
  r.rt.personas.markChild(r.child().id, { idleSince: Date.now() });
  armIdle(r.rt, se.id);
  const personaId = se.personaId;
  placeAgent(r.rt, se.id, null);
  assert.equal(idleArmed(se.id), false, 'its idle end is cleared');
  assert.equal(r.store.state.personas[personaId].child, undefined, 'its stay, result and idle time are gone');
});

test('the end of any of its turns starts its day again: one that ends, fails, or is stopped', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('Reviewed.'));
  const { name, se } = await stayed(r);
  const since = () => r.store.state.personas[se.personaId].child.idleSince;
  /** One more turn of its, after its idle time is set back a while, and that the turn’s end set it again. @param {(c: any) => Promise<void>} turn @param {() => void} [during] */
  const again = async (turn, during) => {
    r.rt.personas.markChild(se.personaId, { idleSince: 1 });
    r.play.child.push(turn);
    r.rt.sendMessage(r.t.id, { text: `@${name} one more` });
    await until(() => r.rt.turns.has(se.id), 'its turn');
    during?.();
    await until(() => !r.rt.turns.has(se.id) && !r.rt.exiting.has(se.id) && since() > 1, 'its day to start again');
  };
  await again(async (c) => c.text('Done.'));
  await again(async () => {
    throw new Error('the model went away');
  });
  await again(
    (c) => new Promise((_, stop) => c.signal.addEventListener('abort', () => stop(c.signal.reason))),
    () => r.rt.requestStop(se.id, {}),
  );
  assert.ok(r.child(), 'it stays after each');
});
