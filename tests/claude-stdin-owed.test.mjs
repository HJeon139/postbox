// #1975, slice 2: what holds a held-open process between its result and its exit, from #2158’s review (server/adapters/
// claude-stdin.mjs, holdStdin, and claude-reports-owed.mjs, reportsOwed; designs/architecture/background-processes.md, “A report owed”). On a fake
// clock, with recordings (tests/fixtures/claude-code/, 2.1.296) and hand-written events after their shapes.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { holdStdin, REPORT_GRACE_MS } from '../server/adapters/claude-stdin.mjs';

const MINUTE = 60_000;
const result = { type: 'result', subtype: 'success' };
const init = { type: 'system', subtype: 'init' };
const tasks = (/** @type {string[]} */ types, /** @type {string[]} */ waiting = []) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: types.map((task_type, i) => ({ task_id: `t${i}`, task_type })),
  waiting_task_ids: waiting,
});

/** A held stdin with a 10-minute limit, and how many times it ended the process. */
function held() {
  const stdin = new PassThrough();
  stdin.resume();
  const ends = { n: 0 };
  const read = holdStdin(stdin, 'Go', undefined, { ceiling: 10 * MINUTE, end: () => ends.n++ });
  return { stdin, read, ends };
}

/** Runs `body` on a fake clock. @param {() => void} body */
function onFakeClock(body) {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    body();
  } finally {
    mock.timers.reset();
  }
}

test('#1975 background-stopped: a task the person’s interrupt stopped still owes its report, so the report grace closes stdin after its result, not the limit', () =>
  onFakeClock(() => {
    const lines = readFileSync(new URL('fixtures/claude-code/background-stopped.jsonl', import.meta.url), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l));
    const { stdin, read, ends } = held();
    for (const e of lines) read(e);
    assert.equal(stdin.writableEnded, false, 'its one result (55) waits for a report owed');
    mock.timers.tick(REPORT_GRACE_MS);
    assert.equal(stdin.writableEnded, true, 'within the grace');
    assert.equal(ends.n, 0);
  }));

test('#1975 a waiting id alone, with no task listed, holds stdin past the result', () => {
  const { stdin, read } = held();
  read(init);
  read(tasks([], ['w1']));
  read(result);
  assert.equal(stdin.writableEnded, false);
});

test('#1975 a result while a turn the CLI opened still runs isn’t idle: the limit waits for that turn’s result', () =>
  onFakeClock(() => {
    const { read, ends } = held();
    read(init);
    read(tasks(['local_agent']));
    read(init); // a report turn opens before the first turn’s result, as in background-subagent (47, 58)
    read(result);
    mock.timers.tick(20 * MINUTE);
    assert.equal(ends.n, 0, 'a turn runs: the CLI isn’t waiting');
    read(result);
    mock.timers.tick(10 * MINUTE);
    assert.equal(ends.n, 1, 'idle from the last open turn’s result');
  }));

test('#1975 a subagent’s init, naming a parent tool call, neither opens a turn nor pauses the limit (hand-written)', () =>
  onFakeClock(() => {
    const { stdin, read, ends } = held();
    read(init);
    read(tasks(['local_agent']));
    read(result);
    read({ ...init, parent_tool_use_id: 'toolu_agent' });
    mock.timers.tick(10 * MINUTE);
    assert.equal(ends.n, 1, 'the limit ran on');
    read(tasks([]));
    read(result);
    assert.equal(stdin.writableEnded, false, 'a report is owed for the agent task that ended');
  }));

test('#1975 a task’s end that changes only what’s owed starts the limit’s count again', () =>
  onFakeClock(() => {
    const { read, ends } = held();
    read(init);
    read(tasks(['local_agent']));
    read(result);
    mock.timers.tick(9 * MINUTE);
    read({ type: 'system', subtype: 'task_notification', task_id: 't0', status: 'completed' }); // still listed
    mock.timers.tick(9 * MINUTE);
    assert.equal(ends.n, 0, 'counted again from the notification');
    mock.timers.tick(MINUTE);
    assert.equal(ends.n, 1);
  }));

/** Reads `events` through holdStdin, and gives the line (from 1) at which stdin closed, or null. @param {any[]} events */
function closedAt(events) {
  const { stdin, read } = held();
  for (const [i, e] of events.entries()) {
    read(e);
    if (stdin.writableEnded) return i + 1;
  }
  return null;
}

/** An agent’s ScheduleWakeup call and its result, as recorded in loop-held (tests/fixtures/delivery-routes/, 2.1.339). */
const wakeupCall = (/** @type {string} */ id, /** @type {any} */ tool_use_result) => [
  { type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name: 'ScheduleWakeup', input: {} }] } },
  { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id }] }, tool_use_result },
];
const wakeupStarts = { type: 'command_lifecycle', state: 'started', wakeup_source: 'loop_wakeup' };

test('#1975 a background task no snapshot lists still owes its report, by its task_started (hand-written)', () => {
  // In the shape of background-subagent’s task_started (line 21) and task_notification (45), with no snapshot at all.
  const started = { type: 'system', subtype: 'task_started', task_id: 'b9', task_type: 'local_bash', is_backgrounded: true };
  const notified = { type: 'system', subtype: 'task_notification', task_id: 'b9', status: 'completed' };
  assert.equal(closedAt([init, started, notified, result, init, result]), 6, 'at the report turn’s result, not the first (4)');
});

test('#1975 a /loop wakeup’s turn doesn’t pay a report owed: stdin waits for the report turn (hand-written)', () => {
  const listed = { type: 'system', subtype: 'background_tasks_changed', tasks: [{ task_id: 'b1', task_type: 'local_bash' }], waiting_task_ids: [] };
  const empty = { type: 'system', subtype: 'background_tasks_changed', tasks: [], waiting_task_ids: [] };
  const scheduled = wakeupCall('toolu_w1', { scheduledFor: 1796834940000 });
  const stopped = wakeupCall('toolu_w2', { scheduledFor: 0, stopped: true });
  // The job ends while a wakeup is pending; the wakeup’s turn stops the loop; then the CLI reports the job.
  const events = [init, listed, ...scheduled, result, empty, wakeupStarts, init, ...stopped, result, init, result];
  assert.equal(closedAt(events), 13, 'at the report turn’s result, not the wakeup turn’s (11)');
});

test('#1975 an assistant’s words that look like a result don’t close stdin', () => {
  const stdin = new PassThrough();
  stdin.resume();
  const read = holdStdin(stdin, 'Go', undefined);
  read({ type: 'assistant', message: { content: [{ type: 'text', text: '{"type":"result"}' }] } });
  read({ type: 'system', subtype: 'background_tasks_changed', tasks: [] });
  assert.equal(stdin.writableEnded, false);
  read({ type: 'result', subtype: 'success' });
  assert.equal(stdin.writableEnded, true);
  read({ type: 'result', subtype: 'success' });
});

test('#1975 the report grace doesn’t run while another task is still listed: stdin stays open past it', () =>
  onFakeClock(() => {
    const { stdin, read } = held();
    read(init);
    read(tasks(['local_agent', 'local_agent']));
    read(tasks(['local_agent'])); // t1 ended and owes its report; t0 still runs
    read(result);
    mock.timers.tick(2 * REPORT_GRACE_MS);
    assert.equal(stdin.writableEnded, false, 'work is still listed');
  }));

test('#1975 a report turn that starts clears the grace: a long one keeps stdin open until its result', () =>
  onFakeClock(() => {
    const { stdin, read } = held();
    read(init);
    read(tasks(['local_agent']));
    read(tasks([]));
    read(result);
    mock.timers.tick(REPORT_GRACE_MS / 2);
    read(init); // the report turn
    mock.timers.tick(2 * REPORT_GRACE_MS);
    assert.equal(stdin.writableEnded, false, 'the report turn still runs');
    read(result);
    assert.equal(stdin.writableEnded, true, 'at its result');
  }));

test('#1975 the report grace is 10 s: well past the 2.8 to 4.4 s between a result and its report turn in the recordings', () => {
  assert.equal(REPORT_GRACE_MS, 10_000);
});

test('#1975 events that change nothing owed neither cancel nor restart the report grace', () =>
  onFakeClock(() => {
    const { stdin, read } = held();
    read(init);
    read(tasks(['local_agent']));
    read(tasks([]));
    read(result);
    mock.timers.tick(REPORT_GRACE_MS / 2);
    read({ type: 'system', subtype: 'task_updated', task_id: 't0', patch: { status: 'completed' } });
    read({ type: 'assistant', message: { content: [{ type: 'text', text: 'Waiting.' }] } });
    mock.timers.tick(REPORT_GRACE_MS / 2 - 1);
    assert.equal(stdin.writableEnded, false);
    mock.timers.tick(1);
    assert.equal(stdin.writableEnded, true, 'at the grace counted from the result');
  }));

test('#1975 the report grace doesn’t run during a turn: a task that ends mid-turn waits for that turn’s result', () =>
  onFakeClock(() => {
    const { stdin, read } = held();
    read(init);
    read(tasks(['local_agent']));
    read(tasks([])); // ended while the first turn still runs
    mock.timers.tick(3 * REPORT_GRACE_MS);
    assert.equal(stdin.writableEnded, false, 'the turn runs on');
  }));

test('#1975 the report grace doesn’t run while a /loop wakeup is pending', () =>
  onFakeClock(() => {
    const { stdin, read } = held();
    read(init);
    read(tasks(['local_agent']));
    read(wakeupCall('toolu_w3', { scheduledFor: 1796834940000 })[0]);
    read(wakeupCall('toolu_w3', { scheduledFor: 1796834940000 })[1]);
    read(result);
    read(tasks([])); // a report owed, and a wakeup pending
    mock.timers.tick(3 * REPORT_GRACE_MS);
    assert.equal(stdin.writableEnded, false, 'closing would end the loop');
  }));

test('#1975 a message written while a report is owed: stdin stays open until the report turn has run, in either order (hand-written)', () => {
  // In background-done’s shape: the job listed (line 20), the first turn’s result (32), the job’s end (34, 35); then a
  // person’s message written in, and two turns: the message’s and the report’s, which the CLI may run in either order.
  for (const order of ['message first', 'report first']) {
    const { stdin, read } = held();
    read(init);
    read(tasks(['local_bash']));
    read(result);
    read(tasks([]));
    read.wrote();
    read(init);
    read(result);
    assert.equal(stdin.writableEnded, false, `${order}: one turn ran, and one of the two still owes`);
    read(init);
    read(result);
    assert.equal(stdin.writableEnded, true, `${order}: closed once both have run`);
  }
});
