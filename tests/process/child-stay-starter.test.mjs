// A stop of the agent that started a staying temporary agent (#2594, server/child-stay.mjs’s keepOnStop): it stops work
// and makes no agent leave the list (the owner, 25 December 2026). The staying agent stays, its own turn stopped if it
// had one, and the starter’s next turn asks it, once, to keep only the ones it has a planned use for. Removing the
// starter still takes them with it. Through the runtime with a scripted backend and real git.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cleanText } from '../../server/child-stay.mjs';
import { childSession, sessionOf, setup, sleep, start, until } from './child-room.mjs';

/** A staying child that has given its result, and its starter, whose turn has ended. @param {any} r */
async function stayed(r) {
  r.play.child.push(async (c) => c.text('The design holds.'));
  start(r, 'Review the design, then stay for questions', { stay: true });
  await until(() => r.line()?.state === 'stays', 'its line to say it stays');
  const planner = sessionOf(r, 'planner');
  await until(() => r.results().length === 1 && !r.rt.turns.has(planner.id), 'the result, and its starter’s turn over');
  return { name: r.child().handle, se: childSession(r), planner };
}

/** The asks to clean up that @planner’s next turn reads. @param {any} r */
const asks = (r) => (sessionOf(r, 'planner').context ?? []).filter((/** @type {string} */ t) => t.includes('You were stopped, and '));

/** A turn that runs until it’s stopped. @param {any} c */
const untilStopped = (c) => new Promise((_, stop) => c.signal.addEventListener('abort', () => stop(c.signal.reason)));

test('a Stop on its idle starter leaves it in the room with its session, and asks the starter once to clean up', async () => {
  const r = setup();
  const { name, se } = await stayed(r);
  r.rt.requestStop(sessionOf(r, 'planner').id, {});
  r.rt.requestStop(sessionOf(r, 'planner').id, {});
  await sleep(100);
  assert.ok(r.child() && r.store.state.sessions[se.id], 'it stays, with its session');
  assert.equal(r.line().state, 'stays');
  assert.deepEqual(asks(r), [`[Postbox] ${cleanText([name])}`], 'once, however many Stops');
  assert.match(cleanText([name]), /Keep each only while you have a planned further use for it, and end the rest with stop_agent\./);
});

test('a Stop on its working starter, or the run clock’s, stops its own turn and leaves it in the room', async () => {
  for (const by of ['you', 'clock']) {
    const r = setup();
    const { name, se, planner } = await stayed(r);
    r.play.child.push(untilStopped);
    r.play.planner.push(untilStopped);
    r.rt.sendMessage(r.t.id, { text: `@planner and @${name}, one more` });
    await until(() => r.rt.turns.has(planner.id) && r.rt.turns.has(se.id), 'both turns');
    if (by === 'you') r.rt.requestStop(planner.id, { jobs: 'stop' });
    else r.rt.stop(planner.id, { by: 'clock', silent: true });
    await until(() => !r.rt.turns.has(se.id) && !r.rt.exiting.has(se.id), `its turn to be stopped with its starter’s (${by})`);
    await sleep(100);
    assert.ok(r.child() && r.store.state.sessions[se.id], `it stays (${by})`);
    assert.equal(asks(r).length, 1, `its starter is asked (${by})`);
  }
});

test('removing its starter ends it, and tells nobody', async () => {
  const r = setup();
  const { planner } = await stayed(r);
  const critic = sessionOf(r, 'critic');
  r.rt.deleteSession(planner.id);
  await r.gone();
  assert.equal(r.line().state, 'stopped');
  assert.deepEqual(r.rt.delivery.inbox(critic.id), [], 'nobody is told');
});

test('a starter with no agent that stays is asked nothing when it’s stopped', async () => {
  const r = setup();
  r.play.child.push(untilStopped);
  start(r, 'Check it');
  await until(() => r.child() && r.rt.turns.has(childSession(r).id), 'the child at work');
  await until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its starter’s turn to end');
  r.rt.requestStop(sessionOf(r, 'planner').id, {});
  await r.gone();
  assert.deepEqual(asks(r), [], 'a temporary agent at work ends with the Stop, and nothing asks about it');
});
