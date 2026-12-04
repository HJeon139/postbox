// A host turn whose start the host never confirmed, when Postbox restarts (#2088): on 3 Dec Postbox died between
// allocating two host turns and sending their starts, and the restart showed each as “Interrupted · The host has no
// record of it”, then resumed it with a notice to carry on, so the message that woke it never reached the agent.
// A start never confirmed is sent again, with the same host turn ID and the entries it took; the host’s turn-exists
// guard (daemon-start.mjs) makes a start that did arrive attach instead of running twice. A confirmed turn the host
// has no record of is still Interrupted, as in tests/remote-turns-restart.test.mjs.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { createFakeDaemon } from './fake-daemon.mjs';
import { HANDLERS } from './fake-daemon-handlers.mjs';
import { messageOf, restarted, rig, running, settled, sleep, starts, startUp, until } from './remote-turns-helpers.mjs';

const ASKED = 'Please write hello.txt';
const saidTurnExists = (r) => r.d.sent.some((m) => m.type === 'error' && m.code === 'turn-exists');
const failedOf = (r) => r.store.items(r.t.id).filter((i) => i.kind === 'agent' && i.status === 'failed');

/**
 * 3 Dec’s case: the person’s message starts a host turn, its start never becomes a turn on the host (the fake
 * daemon drops it, as the host never got it), and Postbox stops before the host says started. Then Postbox starts
 * again on the same store, as server/index.mjs does: the host turns restored, then the inbox drained.
 * @param {{ arrives?: boolean, saved?: (remoteTurn: any) => any }} [o]  arrives: the start did reach the host, after
 *   the welcome the restart reads; saved: the session’s remoteTurn as the restart finds it, from the one saved
 */
async function diedBeforeStarted({ arrives = false, saved } = {}) {
  const d = createFakeDaemon({ autoEnd: false, callLines: true });
  const first = rig({ d });
  const real = HANDLERS.start;
  HANDLERS.start = () => {};
  try {
    first.rt.sendMessage(first.t.id, { text: ASKED });
    await until(() => starts(d).length === 1, 'the start sent');
  } finally {
    HANDLERS.start = real;
  }
  const lost = starts(d)[0].turn;
  assert.notEqual(first.se().remoteTurn.started, true, 'never confirmed');
  await first.rt.stopTurns({ graceMs: 0 });
  first.rt.remote.close();
  d.drop();
  d.connect();
  const r = rig({ store: first.store, d });
  for (const [threadId, list] of Object.entries(r.store.state.items))
    for (const it of list) if (it.status === 'streaming') arrange.setItem(r.rt, threadId, it.id, { status: 'stopped' });
  if (saved) {
    const remoteTurn = saved(r.se().remoteTurn);
    arrange.setSession(r.rt, r.se().id, { remoteTurn });
    assert.deepEqual(r.se().remoteTurn, remoteTurn, 'saved as arranged');
  }
  r.rt.restoreRemoteTurns();
  r.rt.drainAll();
  // It reaches the host now, after the welcome the restart reads: that welcome doesn’t list it.
  if (arrives) r.d.addTurn(lost);
  return { r, lost };
}

test('#2088 a host turn whose start was never confirmed is started again after a restart, with its message, not Interrupted', async () => {
  const { r, lost } = await diedBeforeStarted();
  await until(() => starts(r.d).length === 2, 'the start sent again');
  const again = starts(r.d)[1];
  assert.equal(again.turn, lost, 'the same host turn, so a start that did arrive is turn-exists');
  assert.match(messageOf(again), new RegExp(ASKED), 'the message it carried');
  assert.doesNotMatch(messageOf(again), /was interrupted before it finished/);
  r.d.end(lost);
  await settled(r);
  assert.deepEqual(failedOf(r), [], 'no Interrupted card');
  assert.equal(r.se().needs, null);
  assert.equal(r.store.items(r.t.id).filter((i) => i.kind === 'agent' && i.status === 'done' && i.text).length, 1, 'one reply');
});

test('#2088 a start that did reach the host, missing from the welcome, attaches on turn-exists and runs once', async () => {
  const { r, lost } = await diedBeforeStarted({ arrives: true });
  await until(() => r.d.received.some((m) => m.type === 'read' && m.turn === lost), 'the turn read, as attached');
  assert.ok(
    r.d.sent.some((m) => m.type === 'error' && m.code === 'turn-exists' && m.turn === lost),
    'the host said turn-exists',
  );
  assert.equal(r.d.turns.size, 1, 'one turn on the host');
  r.d.end(lost);
  await settled(r);
  assert.deepEqual(failedOf(r), [], 'not failed: it attached');
  assert.equal(r.se().remoteTurn.state, 'done');
});

/**
 * The turn is Interrupted, as before #2088, and its host turn isn’t started again: the resume Postbox then makes on
 * its own is a host turn of its own, which carries the interruption’s notice.
 * @param {any} r @param {string} lost  the host turn’s ID @param {number} sent  the starts sent for it before the restart
 */
async function interruptedNotStartedAgain(r, lost, sent) {
  await until(() => failedOf(r).length === 1, 'Interrupted');
  assert.match(failedOf(r)[0].error, /the host has no record of it/);
  await until(() => starts(r.d).some((m) => m.turn !== lost), 'the resume’s start');
  await sleep(20);
  assert.equal(starts(r.d).filter((m) => m.turn === lost).length, sent, 'no start sent again for the lost host turn');
  assert.match(messageOf(starts(r.d).at(-1)), /was interrupted before it finished/);
}

test('#2088 a confirmed host turn that took a message, which the host has no record of, is still Interrupted', async () => {
  const { r, lost } = await diedBeforeStarted({ saved: (remoteTurn) => ({ ...remoteTurn, started: true }) });
  await interruptedNotStartedAgain(r, lost, 1);
});

test('#2088 a host turn saved before starts were recorded, which took a message, is still Interrupted', async () => {
  const { r, lost } = await diedBeforeStarted({ saved: ({ started, ...remoteTurn }) => remoteTurn });
  await interruptedNotStartedAgain(r, lost, 1);
});

test('#2088 a host turn never confirmed that took no entries is still Interrupted, not started again', async () => {
  const { store, d } = restarted({ welcome: 'missing' });
  const r = rig({ store, d });
  arrange.setSession(r.rt, r.se().id, { remoteTurn: { ...r.se().remoteTurn, state: 'running', started: false } });
  startUp(r);
  await interruptedNotStartedAgain(r, 'host-turn-1', 0);
});

test('#2088 the turn after the one started again gets a host turn ID of its own, and runs', async () => {
  const { r, lost } = await diedBeforeStarted();
  await until(() => starts(r.d).length === 2, 'the start sent again');
  r.d.end(lost);
  await settled(r);
  const next = await running(r, 'And goodbye.txt');
  assert.notEqual(next, lost, 'the lost host turn’s ID is taken once');
  assert.equal(starts(r.d).length, 3);
  assert.equal(saidTurnExists(r), false, 'a new turn, not an attach to the old one');
  r.d.end(next);
  await settled(r);
  assert.deepEqual(failedOf(r), []);
});

test('#2088 a start to send again for one host isn’t taken by the agent’s next turn on another host', async () => {
  const r = rig();
  // As startAgain (turns-resume.mjs) records it, for a host the agent has moved off since.
  r.rt.remote.startAgain.set(r.se().id, { hostId: 'another-host', turn: 'lost-turn' });
  const turn = await running(r, ASKED);
  assert.notEqual(turn, 'lost-turn', 'a host turn ID of its own');
  assert.equal(saidTurnExists(r), false);
  assert.equal(r.rt.remote.startAgain.size, 0, 'and the other host’s isn’t kept for a later turn');
  r.d.end(turn);
  await settled(r);
});

test('#2088 the session records the host turn’s start as confirmed when the host says started', async () => {
  const r = rig();
  const turn = await running(r, ASKED);
  // Allocated unconfirmed (diedBeforeStarted checks that), and confirmed by the host’s started.
  assert.equal(r.se().remoteTurn.started, true);
  r.d.end(turn);
  await settled(r);
});
