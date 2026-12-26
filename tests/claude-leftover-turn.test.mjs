// A process that resumes a session whose job died with the process before it: Claude Code (2.1.339) first closes that
// job off in a turn of its own, whose empty result comes before it reads Postbox’s message (server/adapters/claude-stdin.mjs,
// holdStdin, and claude-live.mjs). The events are hand-written after a real room’s recording.

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { holdStdin } from '../server/adapters/claude-stdin.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { lines, RECORDING } from './live-admission-room.mjs';
import { room, until } from './live-process-room.mjs';

const init = { type: 'system', subtype: 'init' };
const result = { type: 'result', subtype: 'success' };
const echo = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Go' }] }, parent_tool_use_id: null, isReplay: true };
const leftover = [
  { type: 'system', subtype: 'task_notification', task_id: 'b_old', status: 'stopped' },
  init,
  { type: 'result', subtype: 'success', num_turns: 0, origin: { kind: 'task-notification' } },
];

/** Reads `events` through holdStdin, and tells whether stdin closed; 'wrote' writes a message in. @param {any[]} events */
function closes(...events) {
  const stdin = new PassThrough();
  stdin.resume();
  const read = holdStdin(stdin, 'Go', undefined);
  for (const e of events) e === 'wrote' ? read.wrote() : read(e);
  return stdin.writableEnded;
}

test('#2787 the result of a leftover turn, before the message’s echo, doesn’t close stdin; the message’s own does', () => {
  assert.equal(closes(...leftover), false);
  assert.equal(closes(...leftover, init, echo, result), true);
});

const listing = (/** @type {string[]} */ ...ids) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: ids.map((task_id) => ({ task_id, task_type: 'local_bash' })),
});

test('#2787 once the message’s result has come, a report turn’s result closes stdin as before', () => {
  assert.equal(closes(init, echo, listing('b1'), result, listing(), init, leftover[2]), true);
});

test('#2787 a turn that runs ahead of a message written into the process doesn’t close stdin on it, and its result pays for the report it gave', () => {
  const running = [init, echo, listing('b1'), result, 'wrote', listing(), ...leftover.slice(1)];
  assert.equal(closes(...running), false, 'the message isn’t read yet');
  assert.equal(closes(...running, init, echo, result), true, 'b1’s report was the turn that ran ahead');
  // With another job running on, nothing stays owed, so the next message can enter (claude-live.mjs, admit).
  const read = holdStdin(new PassThrough(), 'Go', undefined);
  for (const e of [init, echo, listing('b1', 'b2'), result]) read(e);
  read.wrote();
  for (const e of [listing('b2'), ...leftover.slice(1), init, echo, result]) read(e);
  assert.equal(read.owed(), 0);
  // An uncounted turn that runs ahead, with nothing owed, pays for nothing: b1’s report, when it comes, still closes stdin.
  const uncounted = [init, echo, listing('b1'), result, 'wrote', ...leftover.slice(1), init, echo, result];
  assert.equal(closes(...uncounted), false, 'b1 runs on');
  assert.equal(closes(...uncounted, listing(), init, leftover[2]), true);
});

test('#2787 after a leftover turn, the message’s turn ends at its own result with its job running, and the next message enters', {
  timeout: 15_000,
}, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const recording = fixture(RECORDING);
  const r = room([[...leftover, ...recording], 'block'], { pauseAfter: leftover.length + 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.spawned[0]?.paused, 'the CLI finished the turn, its job running');
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true, 'the turn ended, its process running on');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn runs');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await until(() => lines(r.spawned[0]).length === 2, 'the next message was written into the running process');
  go();
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  assert.equal(r.spawned.length, 1, 'no second process');
  const replies = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent');
  assert.match(replies[0]?.text ?? '', /Background waiting/, 'the first turn didn’t end at the leftover turn’s result, with no reply');
});

// The CLI had a report queued that Postbox didn’t count, as for a subagent it reports twice.
test('#2787 a report turn that runs ahead of a message written into the process doesn’t end that message’s turn', { timeout: 15_000 }, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const recording = fixture(RECORDING);
  const r = room([[...recording.slice(0, 12), ...leftover.slice(1), ...recording.slice(12)], 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Please acknowledge.' });
  await until(() => lines(r.spawned[0]).length === 2, 'the message was written into the running process');
  const turn = r.rt.turns.get(r.se.id);
  go();
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  const replies = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent');
  assert.ok(turn, 'its turn ran');
  assert.equal(
    replies.find((/** @type {any} */ i) => /STEER-OK/.test(i.text ?? ''))?.turnId,
    turn.id ?? turn.turnId,
    'the reply the CLI gave it (line 18) is that turn’s',
  );
});

test('#2787 a job’s report that runs ahead of a written message leaves nothing owed, and the next message enters while another job runs', {
  timeout: 15_000,
}, async () => {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const rec = fixture(RECORDING);
  const two = { ...rec[4], tasks: [...rec[4].tasks, { task_id: 'b2', task_type: 'local_bash' }] };
  const one = { ...rec[4], tasks: [{ task_id: 'b2', task_type: 'local_bash' }] };
  // The first turn lists two jobs; the message is written at its result; the first job ends, and its report (lines 23
  // to 25) runs before the message’s turn (13 to 19).
  const stream = [...rec.slice(0, 4), two, ...rec.slice(5, 12), rec[19], rec[20], one, ...rec.slice(22, 25), ...rec.slice(12, 19)];
  const r = room([stream, 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the jobs in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'Please acknowledge.' });
  await until(() => lines(r.spawned[0]).length === 2, 'the message was written into the running process');
  go();
  await until(() => r.spawned[0].stdin.length > 0 && !r.rt.turns.has(r.se.id), 'the message’s turn ended');
  r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
  await until(() => lines(r.spawned[0]).length === 3, 'the next message was written into the running process');
  await r.rt.running.executionOf(r.se.id)?.control.stop?.([]);
});
