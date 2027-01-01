// What a clean shutdown stops in an agent’s process while a turn runs in it (#2898, server/shutdown-turns.mjs): the
// restart gives the turn’s message again, which says nothing of work an earlier turn started, and a turn Claude Code
// opened itself has no message to give. Each leaves the agent one wake that says what stopped.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopTurns } from '../server/shutdown-turns.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { JOB, leftRunning } from './codex-live-room.mjs';
import { room, runtimeOn, sleep, until } from './live-process-room.mjs';

/** The agent’s waiting entries that wake it for what stopped. @param {any} rt @param {string} sessionId */
const wakes = (rt, sessionId) => rt.delivery.inbox(sessionId).filter((/** @type {any} */ e) => e.state === 'waiting' && e.message?.stoppedJobs);

test('#2898 a shutdown in a turn Claude Code opened to report an ended job wakes the agent after the start, to report it', { timeout: 15_000 }, async () => {
  // background-done held at line 36, the init of the turn that reports its job, which has already ended.
  const r = room(['background-done'], { pauseAfter: 36, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused && r.rt.turns.get(r.se.id)?.kind === 'cli', 'Claude Code opened a turn of its own');
  await stopTurns(r.rt, { graceMs: 200 });
  assert.equal(wakes(r.rt, r.se.id).length, 1, 'one wake');
  const next = runtimeOn(r.store, ['block']);
  next.rt.drainAll();
  await until(() => next.spawned.length === 1, 'the start gives it a turn');
  assert.match(next.spawned[0].stdin, /your turn on what background work had reported/);
  assert.doesNotMatch(next.spawned[0].stdin, /Start it again/, 'the work isn’t run twice');
});

test('#2898 a shutdown in a later turn tells a Codex agent that an earlier turn’s command stopped', async () => {
  const r = await leftRunning({ secondWaits: true });
  r.rt.sendMessage(r.t.id, { text: '@gpt a question' });
  await until(() => r.rt.turns.has(r.se.id) && r.starts(r.servers[0]).length === 2, 'its second turn runs');
  await stopTurns(r.rt, { graceMs: 200 });
  const [wake, ...more] = wakes(r.rt, r.se.id);
  assert.equal(more.length, 0, 'one wake');
  assert.deepEqual(wake?.message.stoppedJobs, [JOB]);
  assert.match(wake.message.text, /Postbox shut down while your background work ran, and stopped it/);
});

test('#2898 a subagent the stopped turn itself started isn’t in the wake, since its message is given again', { timeout: 15_000 }, async () => {
  const bg = fixture('background-done');
  // A first turn leaves a job running; the second starts a subagent, and is stopped.
  const both = { ...bg[19], tasks: [...bg[19].tasks, { task_id: 'sub2', task_type: 'local_agent', description: 'x' }] };
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([[...bg.slice(0, 32), bg[35], both], 'block'], { pauseAfter: 32, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived && !r.rt.turns.has(r.se.id), 'the first turn ended');
  r.rt.sendMessage(r.t.id, { text: '@coder start a subagent' });
  await until(() => r.rt.turns.has(r.se.id), 'the second turn runs');
  go();
  await until(() => r.rt.running.executionOf(r.se.id)?.control.holding?.().subagents === 1, 'its subagent works');
  await stopTurns(r.rt, { graceMs: 200 });
  const [wake] = wakes(r.rt, r.se.id);
  assert.equal(wake?.message.stoppedJobs.length, 1, 'the first turn’s job');
  assert.doesNotMatch(wake.message.text, /subagent/);
});

test('#2898 a /loop’s own turn cut by a shutdown is told the loop ended, not that work had reported', { timeout: 15_000 }, async () => {
  const bg = fixture('background-done');
  const loop = { type: 'command_lifecycle', state: 'started', wakeup_source: 'loop_wakeup' };
  const call = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'w1', name: 'ScheduleWakeup', input: {} }] } };
  const scheduled = {
    type: 'user',
    message: { content: [{ type: 'tool_result', tool_use_id: 'w1', content: 'ok' }] },
    tool_use_result: { scheduledFor: 999_999_999_999 },
  };
  const r = room([[bg[0], call, scheduled, bg[26], bg[31], loop, bg[35], bg[36]], 'block'], { pauseAfter: 7, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder loop' });
  await until(() => r.rt.turns.get(r.se.id)?.kind === 'cli', 'its wakeup’s turn runs');
  await sleep(20);
  await stopTurns(r.rt, { graceMs: 200 });
  const [wake] = wakes(r.rt, r.se.id);
  assert.match(wake?.message.text, /so the loop has ended/);
  assert.doesNotMatch(wake.message.text, /had reported/);
});
