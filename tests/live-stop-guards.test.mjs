// #1975, slice 2, part 2a, from #2165’s review: what a Stop does to a Claude Code process that outlived its turn, and
// what waits behind it. Through the normal turn path, with recordings (tests/fixtures/claude-code/, 2.1.296) played by a
// stand-in CLI that holds stdin open, and a fake kill; a process that won’t exit has its exit held back for good.

import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { STOP_WATCHDOG_MS } from '../server/live-stop.mjs';
import { clockAction } from '../server/run-clock.mjs';
import { installRunClock } from '../server/run-clock-install.mjs';
import * as arrange from './arrange.mjs';
import { room, until } from './live-process-room.mjs';
import { eio } from './outage-log.mjs';

/** A recording held after `line`, its process running on past its first turn, until `go`. */
async function heldAt(/** @type {string} */ name, /** @type {number} */ line) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([name, 'block'], { pauseAfter: line, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  return { ...r, go };
}

/** The process’s exit never comes, as for a CLI that ignores its signals. @param {any} child */
function neverExits(child) {
  const emit = child.emit.bind(child);
  child.emit = (/** @type {string} */ event, /** @type {any[]} */ ...args) => (event === 'exit' || event === 'close' ? true : emit(event, ...args));
}

/** Runs `stop` with the clock faked, then moves it past the Stop’s bound. @param {() => unknown} stop */
function pastTheBound(stop) {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    stop();
    mock.timers.tick(STOP_WATCHDOG_MS);
  } finally {
    mock.timers.reset();
  }
}

const held = (/** @type {string} */ text) => ({ message: { kind: 'user', text }, summarizeTo: null, threadId: null });

test('#1975 an idle Stop of a process that won’t exit lets go of it at the bound, and what waited behind it starts', { timeout: 20_000 }, async () => {
  const { rt, se, spawned, children } = await heldAt('background-done', 33);
  neverExits(children[0]);
  arrange.setSession(rt, se.id, { allowOnce: ['Bash(ls)'] }); // so it can’t enter the process (2b) and waits behind it
  rt.turnService.run(se.id, { kind: 'user', text: 'And then this.' });
  const execution = /** @type {any} */ (rt.running.executionOf(se.id));
  assert.equal(execution.held.length, 1, 'the message waits behind the process');
  pastTheBound(() => assert.equal(arrange.stopTurn(rt, se.id, { jobs: 'stop' }), true, 'Stop found the process'));
  await until(() => rt.running.executionOf(se.id) !== execution, 'its record went at the bound');
  assert.equal(rt.store.pending.session(se.id).liveProcess, null, 'and the page no longer reads a change as waiting for it');
  await until(() => spawned.length === 2, 'the waiting message started a process of its own');
  await until(() => !rt.running.busy(se.id), 'and the agent is free again');
});

test('#1975 the Stop watchdog of a CLI-started turn releases what waited behind the process, not drops it', { timeout: 20_000 }, async () => {
  // monitor held at line 82, inside the turn the CLI started for the Monitor’s first event (its init at 81).
  const { rt, se, spawned, children } = await heldAt('monitor', 82);
  await until(() => rt.turns.has(se.id), 'the CLI’s turn runs');
  neverExits(children[0]);
  // A message that waited behind the process while it was idle, as waitsBehind holds one there.
  /** @type {any} */ (rt.running.executionOf(se.id)).held.push(held('Held while it was idle.'));
  pastTheBound(() => arrange.stopTurn(rt, se.id, { jobs: 'stop' }));
  assert.equal(rt.store.pending.session(se.id).liveProcess, null, 'the watchdog ended what the page reads of it');
  await until(() => spawned.length === 2, 'the held message started a process of its own after the watchdog');
  assert.match(spawned[1].stdin, /Held while it was idle\./);
});

test('#1975 a turn the CLI starts itself leaves the rules the person allowed once for the next turn Postbox starts', { timeout: 15_000 }, async () => {
  const { rt, store, se, go } = await heldAt('background-done', 33);
  arrange.setSession(rt, se.id, { allowOnce: ['Bash(ls)'] });
  go(); // the job ends, and the CLI starts its report turn (init 36)
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.deepEqual(store.state.sessions[se.id].allowOnce, ['Bash(ls)'], 'still there for the next turn');
});

test('#1975 Stop during a CLI-started turn asks about the process’s jobs, an earlier turn’s Monitor too, and can keep it', { timeout: 15_000 }, async () => {
  const { rt, se } = await heldAt('monitor', 82);
  await until(() => rt.turns.has(se.id), 'the CLI’s turn runs');
  const asked = rt.requestStop(se.id, {});
  assert.equal(asked.ask?.jobs, 1, 'it asks, as for a turn with a running job');
  const turn = rt.turns.get(se.id);
  rt.requestStop(se.id, { jobs: 'keep' });
  assert.equal(turn.keepJobs.size, 1, 'and keeps the Monitor the first turn started');
});

test('#1975 the idle Stop’s question goes when the Stop is taken, and when the process exits', { timeout: 15_000 }, async () => {
  const first = await heldAt('background-done', 33);
  assert.ok(first.rt.requestStop(first.se.id, {}).ask, 'it asks about the running job');
  assert.ok(first.store.state.sessions[first.se.id].stopAsk);
  first.rt.requestStop(first.se.id, { jobs: 'stop' });
  assert.equal(first.store.state.sessions[first.se.id].stopAsk, null, 'taken');
  const second = await heldAt('background-done', 33);
  assert.ok(second.rt.requestStop(second.se.id, {}).ask);
  // The process ends with no turn of its own after it, the question unanswered: a crash.
  second.children[0].emit('exit', 1, null);
  second.children[0].emit('close', 1, null);
  await until(() => second.rt.running.executionOf(second.se.id) === undefined, 'the process exited');
  assert.equal(second.store.state.sessions[second.se.id].stopAsk, null, 'gone with the process');
});

test('#1975 a run clock’s pause stops a process that ran on past its turn, as it stops a running turn', { timeout: 15_000 }, async () => {
  const r = room(['background-done', 'block'], { pauseAfter: 33, resume: new Promise(() => {}) });
  installRunClock(r.rt);
  clockAction(r.rt, r.se.id, { action: 'start', budgetS: 600 }); // started first: it can’t start while the agent works
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  clockAction(r.rt, r.se.id, { action: 'pause' });
  await until(() => r.killed.length > 0, 'the paused agent’s process got its signal');
});

test('#1975 a store outage between turns stops a process that ran on past its turn, as it stops a running turn', { timeout: 15_000 }, async () => {
  const { rt, store, se, killed } = await heldAt('background-done', 33);
  store.fail(eio());
  assert.equal(store.writable, false);
  assert.equal(/** @type {any} */ (rt.running.executionOf(se.id))?.retiring ?? true, true, 'its token refused from the outage');
  await until(() => killed.length > 0, 'the process got Stop’s signal');
});

test('#1975 while the store can’t be written, a turn the CLI starts itself opens nothing', { timeout: 15_000 }, async () => {
  const { rt, se, go } = await heldAt('background-done', 33);
  const begun = /** @type {any[]} */ ([]);
  const begin = rt.running.begin.bind(rt.running);
  rt.running.begin = (/** @type {any} */ turn) => {
    begun.push(turn);
    return begin(turn);
  };
  // Writes closed, without the outage’s sweep, which would stop the process first: the check in cliTurn alone.
  Object.defineProperty(rt.store, 'writable', { get: () => false, configurable: true });
  go(); // the job ends, and the CLI starts its report turn (init 36)
  await until(() => rt.running.executionOf(se.id) === undefined, 'the process exited');
  assert.deepEqual(begun, [], 'no turn opened');
});
