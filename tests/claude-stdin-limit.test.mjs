// #1975, slice 2: the limit on a held-open process (designs/architecture/background-processes.md, “The limit on a
// process held open past its result”). With stdin open the CLI’s own idle ceiling never starts, so Postbox keeps the
// same limit (server/adapters/claude-stdin.mjs, heldLimit). On a fake clock, with hand-written events after the recorded
// snapshots’ and ScheduleWakeup calls’ shapes (tests/fixtures/claude-code/, tests/fixtures/delivery-routes/).

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { mock, test } from 'node:test';
import { holdStdin, promptIn, REPORT_GRACE_MS, waitCeiling } from '../server/adapters/claude-stdin.mjs';

const result = { type: 'result', subtype: 'success' };
const init = { type: 'system', subtype: 'init' };
const monitorCall = { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_m', name: 'Monitor', input: {} }] } };
const monitorStarted = { type: 'system', subtype: 'task_started', task_id: 't0', tool_use_id: 'toolu_m', task_type: 'local_bash' };
/** A ScheduleWakeup call and its result saying it’s scheduled, as recorded in loop-held. */
const scheduled = [
  { type: 'assistant', message: { content: [{ type: 'tool_use', id: 'toolu_w', name: 'ScheduleWakeup', input: { delaySeconds: 60 } }] } },
  { type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_w' }] }, tool_use_result: { scheduledFor: 1 } },
];

const tasks = (/** @type {string[]} */ types, /** @type {string[]} */ waiting = []) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: types.map((task_type, i) => ({ task_id: `t${i}`, task_type })),
  waiting_task_ids: waiting,
});

/** A held stdin with the given limit, and how many times it ended the process. */
function limited(/** @type {number} */ ceiling) {
  const stdin = new PassThrough();
  stdin.resume();
  const ends = { n: 0 };
  const read = holdStdin(stdin, 'Go', undefined, { ceiling, end: () => ends.n++ });
  return { stdin, read, ends };
}

test('#1975 a snapshot that lists only a subagent’s task and stands for the limit after a result ends the process', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { stdin, read, ends } = limited(600_000);
    read(tasks(['local_agent']));
    mock.timers.tick(700_000);
    assert.equal(ends.n, 0, 'no limit before the result');
    read(result);
    mock.timers.tick(599_999);
    assert.equal(ends.n, 0);
    mock.timers.tick(1);
    assert.equal(ends.n, 1, 'ended at the limit');
    assert.equal(stdin.writableEnded, false, 'by ending the process, not by closing stdin, which would start the CLI’s own wait');
  } finally {
    mock.timers.reset();
  }
});

test('#1975 a newer snapshot or result starts the limit’s count again', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { read, ends } = limited(600_000);
    read(tasks(['local_agent']));
    read(result);
    mock.timers.tick(500_000);
    read(tasks(['local_agent', 'monitor']));
    mock.timers.tick(500_000);
    assert.equal(ends.n, 0, 'a changed snapshot starts it again');
    read(result);
    mock.timers.tick(500_000);
    assert.equal(ends.n, 0, 'and so does a result');
    read(tasks(['local_agent', 'monitor'])); // the same snapshot again isn’t a change
    mock.timers.tick(100_000);
    assert.equal(ends.n, 1);
  } finally {
    mock.timers.reset();
  }
});

test('#1975 a shell task, a pending /loop wakeup or a limit of 0 holds the limit off', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const shell = limited(600_000);
    shell.read(tasks(['local_agent', 'local_bash']));
    shell.read(result);
    mock.timers.tick(10 * 600_000);
    assert.equal(shell.ends.n, 0, 'a shell task: the CLI’s exemption, read wide');
    const loop = limited(600_000);
    loop.read(tasks(['local_agent']));
    for (const e of scheduled) loop.read(e);
    loop.read(result);
    mock.timers.tick(10 * 600_000);
    assert.equal(loop.ends.n, 0, 'a /loop wakeup pending');
    const none = limited(0);
    none.read(tasks(['local_agent']));
    none.read(result);
    mock.timers.tick(10 * 600_000);
    assert.equal(none.ends.n, 0, '0 is no limit');
  } finally {
    mock.timers.reset();
  }
});

test('#1975 a snapshot that empties, then the report turn’s result, closes stdin and clears the limit', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { stdin, read, ends } = limited(600_000);
    read(init); // every recorded stream opens with the first turn’s init
    read(tasks(['local_agent'], ['w1']));
    read(result);
    read(tasks([], ['w1']));
    read(result);
    assert.equal(stdin.writableEnded, false, 'a waiting id alone still holds it');
    read(tasks([]));
    read(result);
    assert.equal(stdin.writableEnded, false, 'not at a result while the two ended tasks’ reports are owed');
    read(init);
    read(result);
    read(init);
    assert.equal(stdin.writableEnded, false, 'nor at the snapshot or an init');
    read(result);
    assert.equal(stdin.writableEnded, true, 'at the last report turn’s result');
    mock.timers.tick(10 * 600_000);
    assert.equal(ends.n, 0, 'the limit was cleared');
  } finally {
    mock.timers.reset();
  }
});

test('#1975 a report owed that never comes: stdin closes after the report grace, not the work ceiling, and at 0 too', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    for (const ceiling of [600_000, 0]) {
      const { stdin, read, ends } = limited(ceiling);
      read(init);
      read(tasks(['local_bash']));
      read(tasks([])); // the agent stopped its job itself, and the CLI reports no stopped task
      read(result);
      mock.timers.tick(REPORT_GRACE_MS - 1);
      assert.equal(stdin.writableEnded, false, `ceiling ${ceiling}: still waiting for the report turn`);
      mock.timers.tick(1);
      assert.equal(stdin.writableEnded, true, `ceiling ${ceiling}: closed at the grace: nothing is listed, so there’s nothing to end`);
      assert.equal(ends.n, 0);
    }
  } finally {
    mock.timers.reset();
  }
});

test('#1975 the limit is the CLI’s own, from the environment it’s given', () => {
  assert.equal(waitCeiling({}), 600_000, 'its default, 10 minutes');
  assert.equal(waitCeiling({ CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '30000' }), 30_000);
  assert.equal(waitCeiling({ CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: '0' }), 0, '0, no limit');
  assert.equal(waitCeiling({ CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: 'soon' }), 600_000);
  assert.equal(waitCeiling({ CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: ' ' }), 600_000);
  assert.equal(waitCeiling({ CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS: String(2 ** 31) }), 0, 'past what a timer holds, which would fire at once: no limit');
});

test('#1975 the limit counts only idle waiting: not while a turn the CLI started itself runs', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { read, ends } = limited(600_000);
    read(tasks(['local_agent']));
    read(result);
    mock.timers.tick(500_000);
    read(init); // the CLI starts a turn of its own, for a job’s end or a Monitor event
    mock.timers.tick(10 * 600_000);
    assert.equal(ends.n, 0, 'paused from the turn’s init');
    read(result);
    mock.timers.tick(599_999);
    assert.equal(ends.n, 0, 'counted again from its result, from nothing');
    mock.timers.tick(1);
    assert.equal(ends.n, 1);
  } finally {
    mock.timers.reset();
  }
});

test('#1975 a Monitor gets no shell exemption: the CLI times it out by itself', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const monitor = limited(600_000);
    monitor.read(monitorCall);
    monitor.read(tasks(['local_bash'])); // listed as local_bash, like a shell command (recorded: monitor.jsonl)
    monitor.read(monitorStarted);
    monitor.read(result);
    mock.timers.tick(600_000);
    assert.equal(monitor.ends.n, 1, 'a Monitor alone counts');
    const unknown = limited(600_000);
    unknown.read(tasks(['local_bash'])); // no task_started seen: kept exempt, never ended sooner than by the CLI
    unknown.read(result);
    mock.timers.tick(10 * 600_000);
    assert.equal(unknown.ends.n, 0);
  } finally {
    mock.timers.reset();
  }
});

test('#1975 the limit stops when the process exits, so it never signals a group after a Stop or a crash', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const env = process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
  process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = '600000';
  try {
    const stdin = new PassThrough();
    stdin.resume();
    const child = Object.assign(new EventEmitter(), { stdin });
    const ends = { n: 0 };
    const read = promptIn(/** @type {any} */ (child), 'Go', undefined, { held: true, end: () => ends.n++ });
    read(tasks(['local_agent']));
    read(result);
    child.emit('exit', null, 'SIGKILL');
    mock.timers.tick(10 * 600_000);
    assert.equal(ends.n, 0);
  } finally {
    if (env === undefined) delete process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS;
    else process.env.CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS = env;
    mock.timers.reset();
  }
});

const byAgent = (/** @type {string} */ type, /** @type {any} */ block) => ({ type, parent_tool_use_id: 'toolu_a', message: { content: [block] } });
const runs = byAgent('assistant', { type: 'tool_use', id: 'toolu_c', name: 'Bash', input: {} });
const ran = byAgent('user', { type: 'tool_result', tool_use_id: 'toolu_c' });

test('#1614 a subagent at work isn’t ended: the limit counts from its last word, and not while a call of its own runs', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { read, ends } = limited(600_000);
    read(tasks(['local_agent']));
    read(result);
    mock.timers.tick(500_000);
    read(runs);
    mock.timers.tick(10 * 600_000);
    assert.equal(ends.n, 0, 'its command runs, and says nothing meanwhile');
    read(ran);
    mock.timers.tick(599_999);
    assert.equal(ends.n, 0);
    read(byAgent('assistant', { type: 'text', text: 'Now the second half.' }));
    mock.timers.tick(599_999);
    assert.equal(ends.n, 0, 'from its last word');
    mock.timers.tick(1);
    assert.equal(ends.n, 1, 'one that says nothing at all for the whole limit is ended');
  } finally {
    mock.timers.reset();
  }
});

test('#1614 a subagent that ended in the middle of a call doesn’t hold the limit off for another', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const { read, ends } = limited(600_000);
    read(tasks(['local_agent', 'local_agent']));
    read(result);
    read(runs);
    read({ type: 'system', subtype: 'task_notification', task_id: 't0', tool_use_id: 'toolu_a', status: 'stopped' });
    mock.timers.tick(600_000);
    assert.equal(ends.n, 1);
  } finally {
    mock.timers.reset();
  }
});
