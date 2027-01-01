// #2785: a background task’s report that starts no turn of its own (server/adapters/claude-reports-owed.mjs). Claude Code
// 2.1.339 gives the report of a job that ends mid-turn to the turn that runs, as a replayed `user` line, and never
// reports one the agent stopped itself. The events are hand-written after a real room’s recordings.

import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { liveTurns } from '../server/adapters/claude-live.mjs';
import { holdStdin } from '../server/adapters/claude-stdin.mjs';
import { fixture } from './claude-stdin-fixture.mjs';
import { lines, RECORDING } from './live-admission-room.mjs';
import { room, until } from './live-process-room.mjs';

const init = { type: 'system', subtype: 'init' };
const result = { type: 'result', subtype: 'success' };
const listing = (/** @type {string[]} */ ...ids) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: ids.map((task_id) => ({ task_id, task_type: 'local_bash' })),
});
const ended = (/** @type {string} */ task_id, status = 'completed') => ({ type: 'system', subtype: 'task_notification', task_id, status });
const report = (/** @type {string} */ id, body = '<status>completed</status>\n<summary>Background command "x" completed</summary>') => ({
  type: 'user',
  message: { role: 'user', content: `<task-notification>\n<task-id>${id}</task-id>\n${body}\n</task-notification>` },
  parent_tool_use_id: null,
  isReplay: true,
  origin: { kind: 'task-notification', producer: 'session-task' },
});
const stops = (/** @type {string} */ task_id) => ({
  type: 'assistant',
  parent_tool_use_id: null,
  message: { content: [{ type: 'tool_use', id: `toolu_${task_id}`, name: 'TaskStop', input: { task_id } }] },
});

/** Reads `events` as a process’s, and gives the reports still owed after them. @param {any[]} events */
function owedAfter(...events) {
  const stdin = new PassThrough();
  stdin.resume();
  const read = holdStdin(stdin, 'Go', undefined);
  for (const e of events) read(e);
  return { owed: read.owed(), closed: stdin.writableEnded };
}

test('#2785 a report given to the running turn pays for its task, so nothing is owed at that turn’s result', () => {
  const before = [init, listing('b1', 'b2'), ended('b1'), listing('b2')];
  assert.equal(owedAfter(...before).owed, 1, 'its report is still to come');
  assert.equal(owedAfter(...before, report('b1'), result).owed, 0);
});

test('#2785 with nothing else running, stdin closes at the result of the turn that was given the report', () => {
  assert.equal(owedAfter(init, listing('b1'), ended('b1'), listing(), report('b1'), result).closed, true);
});

test('#2785 the report turn of one task, given another’s report as it runs, pays for both', () => {
  const events = [init, listing('b1', 'b2', 'b3'), result, ended('b1'), listing('b2', 'b3'), init, ended('b2'), listing('b3'), report('b2'), result];
  assert.equal(owedAfter(...events).owed, 0);
  assert.equal(owedAfter(...events, ended('b3'), listing()).owed, 1, 'and the next task that ends owes its own');
});

test('#2785 only the task’s own last report pays: not a Monitor’s event, another task’s report, or a subagent’s line', () => {
  const before = [init, listing('b1', 'b2'), ended('b1'), listing('b2')];
  const event = report('b1', '<summary>Monitor event: "log"</summary>\n<event><status>completed</status></event>');
  assert.equal(owedAfter(...before, event).owed, 1, 'an event, even one whose text looks like a status');
  assert.equal(owedAfter(...before, report('b2')).owed, 1, 'another task’s');
  assert.equal(owedAfter(...before, { ...report('b1'), parent_tool_use_id: 'toolu_agent' }).owed, 1, 'a subagent’s');
  assert.equal(owedAfter(...before, { ...report('b1'), origin: undefined }).owed, 1, 'a message with those words in it');
});

test('#2785 a task the agent stopped itself owes no report, whether the snapshot or the notification says so first', () => {
  const before = [init, listing('b1', 'b2'), stops('b1')];
  assert.equal(owedAfter(...before, ended('b1', 'stopped'), listing('b2'), result).owed, 0);
  assert.equal(owedAfter(...before, listing('b2'), ended('b1', 'stopped'), result).owed, 0);
  const older = { ...stops('b1'), message: { content: [{ type: 'tool_use', id: 'toolu_b1', name: 'TaskStop', input: { shell_id: 'b1' } }] } };
  assert.equal(owedAfter(init, listing('b1', 'b2'), older, ended('b1', 'stopped'), listing('b2'), result).owed, 0, 'named by shell_id');
});

test('#2785 a task that ended by itself before the agent’s stop, or was stopped another way, still owes its report', () => {
  assert.equal(owedAfter(init, listing('b1', 'b2'), stops('b1'), ended('b1'), listing('b2'), result).owed, 1, 'it finished first');
  assert.equal(owedAfter(init, listing('b1', 'b2'), result, ended('b1', 'stopped'), listing('b2')).owed, 1, 'its time ran out');
});

test('#2785 a stopped task’s end that comes after the turn’s result, with nothing else running, closes stdin then', () => {
  assert.equal(owedAfter(init, listing('b1'), stops('b1'), listing(), result, ended('b1', 'stopped')).closed, true, 'the snapshot said so before the result');
  assert.equal(owedAfter(init, listing('b1'), stops('b1'), result, ended('b1', 'stopped'), listing()).closed, true, 'nothing said so before it');
});

test('#2785 only TaskStop is the agent’s stop, a report in a text block pays, and a turn’s start pays the oldest', () => {
  const reads = {
    type: 'assistant',
    parent_tool_use_id: null,
    message: { content: [{ type: 'tool_use', id: 'toolu_r', name: 'TaskOutput', input: { task_id: 'b1' } }] },
  };
  assert.equal(owedAfter(init, listing('b1', 'b2'), reads, result, ended('b1', 'stopped'), listing('b2')).owed, 1, 'a call that only reads the task');
  const block = { ...report('b1'), message: { role: 'user', content: [{ type: 'text', text: report('b1').message.content }] } };
  assert.equal(owedAfter(init, listing('b1', 'b2'), ended('b1'), listing('b2'), block, result).owed, 0, 'content as blocks');
  const two = [init, listing('b1', 'b2', 'b3'), result, ended('b1'), ended('b2'), listing('b3'), init];
  assert.equal(owedAfter(...two, report('b1')).owed, 1, 'the turn’s start paid for the first to end, which its line names');
});

// No recording has a subagent’s TaskStop (none of 44 recordings with a TaskStop), so this holds today’s rule, on the
// assumption that the CLI skips a stopped command’s report whoever asked for the stop.
test('#2791 a command a subagent stopped with TaskStop owes no report, as one its parent stopped', () => {
  const bySubagent = { ...stops('b1'), parent_tool_use_id: 'toolu_agent' };
  assert.deepEqual(owedAfter(init, listing('b1', 'b2'), bySubagent, ended('b1', 'stopped'), listing('b2'), result), { owed: 0, closed: false });
});

// background-subagent’s Agent call (17) and its task_started (21). On 2.1.339 the CLI writes a stopped agent’s
// notification itself, “was stopped by Claude” among them, so TaskStop pays for a shell, not for an agent.
const subagent = fixture('background-subagent');
const agentTask = subagent[20].task_id;

test('#2791 a background agent the agent stopped still owes its report, by its id or its name', () => {
  const call = structuredClone(subagent[16]);
  call.message.content[0].input.name = 'sleeper';
  const after = [ended(agentTask, 'stopped'), listing(), result];
  const started = [init, call, subagent[20], listing(agentTask)]; // only its task_started says it’s an agent
  assert.deepEqual(owedAfter(...started, stops(agentTask), ...after), { owed: 1, closed: false }, 'by its id');
  assert.deepEqual(owedAfter(...started, stops('sleeper'), ...after), { owed: 1, closed: false }, 'by its name');
  const listed = [init, call, subagent[19]]; // its task_started missed: the snapshot says so
  assert.deepEqual(owedAfter(...listed, stops(agentTask), ...after), { owed: 1, closed: false }, 'known from the snapshot');
});

// The first turn’s job (listed at line 5) runs on throughout; b2 is one more, which ends while that turn runs.
const job = fixture(RECORDING)[4].tasks[0].task_id;
for (const [what, told] of /** @type {[string, any[]][]} */ ([
  ['was reported inside a turn', [ended('b2'), listing(job), report('b2')]],
  ['was stopped by the agent', [stops('b2'), ended('b2', 'stopped'), listing(job)]],
]))
  test(`#2785 a message enters the process while a job runs, after another job ${what}`, { timeout: 15_000 }, async () => {
    const recording = fixture(RECORDING);
    let go = () => {};
    const resume = new Promise((r) => {
      go = () => r(undefined);
    });
    const events = [...recording.slice(0, 11), listing(job, 'b2'), ...told, ...recording.slice(11)];
    const r = room([events, 'block'], { pauseAfter: 13 + told.length, resume });
    r.rt.sendMessage(r.t.id, { text: '@coder run the jobs in the background' });
    await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
    r.rt.turnService.run(r.se.id, { kind: 'user', text: 'And then this.' });
    await until(() => lines(r.spawned[0]).length === 2, 'the message was written into the running process');
    assert.match(JSON.parse(lines(r.spawned[0])[1]).message.content[0].text, /And then this\./);
    go();
    await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
    assert.equal(r.spawned.length, 1, 'no second process');
  });

test('#2785 a report given to a turn isn’t taken for the echo of that turn’s message, which is accepted at its own', () => {
  /** @type {any[]} */
  const accepted = [];
  const live = { accepted: (/** @type {any} */ entries) => accepted.push(entries), retiring: () => false };
  const process = { child: { stdin: new PassThrough() }, read: () => {}, exited: Promise.resolve(), procs: {} };
  const turns = liveTurns({ ctx: { live }, mapper: { push: () => {} }, end: () => {} }, process);
  const handBack = { ...report('a1'), origin: { kind: 'peer', from: 'a1', handback: true } };
  turns.push(init);
  turns.push(report('b1'));
  turns.push(handBack);
  assert.equal(accepted.length, 0, 'neither line is the message’s');
  turns.push({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Go' }] }, parent_tool_use_id: null, isReplay: true });
  assert.equal(accepted.length, 1);
});
