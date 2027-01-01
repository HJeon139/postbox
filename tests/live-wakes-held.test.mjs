// #1975, slice 2, part 3, from #2166’s review: when Postbox ends a process that a background subagent or a pending
// /loop wakeup held open, with no job record to name, the agent is still woken once and told what stopped. And a wake
// never comes for a stop of a running turn, never names a job the person kept, and a delivered wake doesn’t stop a
// later one. Through the normal turn path with recordings played by a stand-in CLI (tests/fixtures/), and a fake kill.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { wakeAfterCrash, wakeForStoppedJobs } from '../server/live-wakes.mjs';
import { settleInterrupted, stopStreaming } from '../server/restart-sweep.mjs';
import { stopTurns } from '../server/turn-stop.mjs';
import * as arrange from './arrange.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { room, runtimeOn, until } from './live-process-room.mjs';
import { folder, opened } from './store-jsonl-fixture.mjs';

const wakes = (/** @type {any} */ rt, /** @type {string} */ id) =>
  rt.delivery.inbox(id).filter((/** @type {any} */ e) => e.state === 'waiting' && e.message?.stoppedJobs);

/**
 * Hand-cut from background-subagent (2.1.296): its first lines, to the Agent call’s result (line 23), with the
 * background subagent listed (line 20), then a result of our own making, so the first turn ends with only the
 * subagent holding the process open.
 */
const SUBAGENT_AT_RESULT = [...fixture('background-subagent').slice(0, 23), { type: 'result', subtype: 'success', is_error: false, result: 'Started.' }];

/** A process held open between turns by `stream`, paused after `line` until `go`. */
async function between(/** @type {string | any[]} */ stream, /** @type {number} */ line) {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([stream, 'block'], { pauseAfter: line, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder go' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  return { ...r, go };
}

test('#1975 a shutdown that ends a pending /loop wakeup wakes the agent once after the start, and says the loop ended', { timeout: 15_000 }, async () => {
  // loop-held (2.1.339) held after its first result (line 11): a wakeup is scheduled, and no job is listed.
  const { rt, se } = await between('delivery-routes/claude-2.1.339-loop-held', 11);
  await stopTurns(rt, { graceMs: 200 });
  const [wake, ...more] = wakes(rt, se.id);
  assert.equal(more.length, 0);
  assert.match(wake?.message.text ?? '', /your \/loop’s next wakeup, so the loop has ended/);
});

test('#1975 after a crash, a process a /loop wakeup held open still wakes the agent once', { timeout: 15_000 }, async () => {
  const { rt, se } = await between('delivery-routes/claude-2.1.339-loop-held', 11);
  wakeAfterCrash(rt);
  const [wake] = wakes(rt, se.id);
  assert.match(wake?.message.text ?? '', /background work with no job record/);
});

test('#1975 a shutdown that ends a background subagent wakes the agent once, naming it (hand-cut stream)', { timeout: 15_000 }, async () => {
  const { rt, se } = await between(SUBAGENT_AT_RESULT, SUBAGENT_AT_RESULT.length);
  await stopTurns(rt, { graceMs: 200 });
  const [wake] = wakes(rt, se.id);
  assert.match(wake?.message.text ?? '', /a background subagent/);
});

test('#1975 the limit ending a background subagent wakes the agent once, naming it (hand-cut stream)', { timeout: 15_000 }, async () => {
  const env = process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
  process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '100';
  try {
    const r = room([SUBAGENT_AT_RESULT, 'block'], { pauseAfter: SUBAGENT_AT_RESULT.length, resume: new Promise(() => {}) });
    r.rt.sendMessage(r.t.id, { text: '@coder go' });
    await until(() => r.killed.length > 0, 'the limit ended the process');
    await until(() => r.spawned.length === 2, 'a turn woke the agent');
    assert.match(r.spawned[1].stdin, /a background subagent/);
  } finally {
    if (env === undefined) delete process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
    else process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = env;
  }
});

test('#1975 a shutdown during a running turn wakes no one: its entries, given again, tell the agent, as on main', { timeout: 15_000 }, async () => {
  // background-done held at line 28, its first turn still running (its result is at 32).
  const r = room(['background-done', 'block'], { pauseAfter: 28, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused && r.rt.turns.has(r.se.id), 'the first turn runs');
  await stopTurns(r.rt, { graceMs: 200 });
  assert.equal(wakes(r.rt, r.se.id).length, 0);
});

test('#1975 a job the person kept isn’t named as stopped, and with nothing else held there’s no wake', { timeout: 15_000 }, async () => {
  const { rt, se } = await between('background-done', 33);
  const jobs = rt.store.state.sessions[se.id].jobs.map((/** @type {any} */ j) => ({ ...j, kept: true }));
  arrange.setSession(rt, se.id, { jobs });
  await stopTurns(rt, { graceMs: 200 });
  assert.equal(wakes(rt, se.id).length, 0);
});

test('#1975 a wake already delivered doesn’t stop a later stop from waking the agent', { timeout: 15_000 }, async () => {
  const { rt, se } = await between('background-done', 33);
  const jobs = rt.store.state.sessions[se.id].jobs;
  const first = wakeForStoppedJobs(rt, se.id, jobs, 'limit', { wake: false });
  assert.ok(first);
  rt.delivery.patch(first, { state: 'delivered' });
  assert.ok(wakeForStoppedJobs(rt, se.id, jobs, 'limit', { wake: false }), 'a second wake for a second stop');
});

test('#1975 a restart after a crash wakes an agent whose process only a /loop wakeup held, though the start’s sweep settles its state', {
  timeout: 20_000,
}, async (t) => {
  const dir = await folder(t);
  const store = await opened(t, dir);
  const first = room(['delivery-routes/claude-2.1.339-loop-held'], { pauseAfter: 11, resume: new Promise(() => {}) }, { store });
  first.rt.sendMessage(first.t.id, { text: '@coder go' });
  await until(() => first.rt.running.executionOf(first.se.id)?.outlived === true && first.spawned[0]?.paused, 'the first turn ended with a wakeup pending');
  assert.ok(first.store.state.sessions[first.se.id].liveProcess, 'its process ran on past its turn, the only sign of the loop that’s stored');
  await store.close(); // the crash
  const next = runtimeOn(await opened(t, dir), ['block']);
  // The start, in server/index.mjs’s order: settleInterrupted settles the session’s state, which ends its wait.
  settleInterrupted(next.rt);
  stopStreaming(next.rt);
  next.rt.expireStaleJobs();
  next.rt.drainAll();
  await until(() => next.spawned.length === 1, 'the stored entry started a turn');
  assert.match(next.spawned[0].stdin, /background work with no job record/);
});

test('#1975 the crash sweep wakes no idle agent with no process and no jobs', { timeout: 15_000 }, () => {
  const r = room(['block']);
  wakeAfterCrash(r.rt);
  assert.equal(wakes(r.rt, r.se.id).length, 0, 'no entry, so no paid wake at every start');
});

test('#1975 after a crash, a wake with no job to name says the work has ended, not to check each job', { timeout: 15_000 }, async () => {
  const { rt, se } = await between('delivery-routes/claude-2.1.339-loop-held', 11);
  wakeAfterCrash(rt);
  const [wake] = wakes(rt, se.id);
  assert.match(wake?.message.text ?? '', /That work has ended\. Start it again if it’s still needed\.$/);
  assert.doesNotMatch(wake?.message.text ?? '', /may still be running/, 'it doesn’t say the work may run on and then that it has ended');
  assert.doesNotMatch(wake.message.text, /Check whether each job/);
});
