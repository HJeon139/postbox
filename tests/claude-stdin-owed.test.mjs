// #1975, slice 2: what holds a held-open process between its result and its exit, from #2158’s review (server/adapters/
// claude-stdin.mjs, reportsOwed and holdStdin; designs/architecture/background-processes.md, “A report owed”). On a fake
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

test('#1975 background-stopped: a task the agent stopped itself closes stdin at the report grace after its result, not the limit', () =>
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
