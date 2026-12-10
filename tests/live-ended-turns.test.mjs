// #2182, item 4 (SF9): a Claude Code process that runs on keeps the turns that ended in it only while one still owns a
// task that’s running, so a long /loop or Monitor keeps a bounded set. A task’s end reaches the turn that started it,
// which records it (ctx.job). With the monitor recording (2.1.296): the first turn starts a Monitor (its
// task_started, line 63) and ends at 80; each tick is a turn the CLI starts itself (81 to 96, 97 to 109, 110 to 121,
// 122 to 136); the Monitor ends during the last tick (its task_notification, 133).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { liveTurns, mapperFor } from '../server/adapters/claude-live.mjs';
import { fakeCtx, fixture } from './claude-stdin-fixture.mjs';

const STREAM = fixture('monitor');

test('the recording starts one task in the first turn, and ends it during the fourth tick', () => {
  const at = (/** @type {string} */ subtype) => STREAM.flatMap((e, i) => (e.subtype === subtype ? [i + 1] : []));
  assert.deepEqual(at('task_started'), [63]);
  assert.deepEqual(at('task_notification'), [133]);
});

test('#2182 only a turn that still owns a running task is kept, and the task’s end reaches that turn', () => {
  const jobs = /** @type {{ turn: string, job: any }[]} */ ([]);
  const ctxOf = (/** @type {string} */ turn) => {
    const ctx = /** @type {any} */ (fakeCtx());
    ctx.job = (/** @type {any} */ job) => jobs.push({ turn, job });
    ctx.checkpoint = () => {};
    return ctx;
  };
  let opened = 0;
  const first = ctxOf('first');
  first.live = {
    outlives: () => {},
    open: () => ({ ctx: Object.assign(ctxOf(`tick ${++opened}`), { live: first.live }), settle: () => {} }),
    control: () => {},
    retiring: () => false,
    exited: () => {},
  };
  const read = Object.assign(() => {}, { holding: () => ({ subagents: 0, looping: false }), wrote: () => {} });
  const turns = /** @type {any} */ (
    liveTurns(
      { ctx: first, mapper: mapperFor(first), end: () => {} },
      { child: { stdin: { writableEnded: false } }, read, exited: Promise.resolve(), procs: {} },
    )
  );
  const kept = /** @type {number[]} */ ([]);
  for (const e of STREAM) {
    turns.push(e);
    turns.read(e);
    if (e.type === 'result') kept.push(turns.earlier.length);
  }
  assert.equal(opened, 5, 'five ticks, each a turn of the CLI’s own');
  // The first turn owns the Monitor until it ends (133): kept through the ticks, then let go with every tick.
  assert.deepEqual(kept, [1, 1, 1, 1, 0, 0], 'the turns kept at each result');
  const ends = jobs.filter((j) => j.job?.state !== 'running');
  assert.deepEqual(
    ends.map((j) => [j.turn, j.job.id, j.job.state]),
    [['first', 'b8cg1m6u6', 'done']],
    'the Monitor’s end reached the turn that started it, once',
  );
});

// Two ended turns that each own a running task: a task’s end goes to the turn that started it, not to every turn kept
// (found in review of #2190). Hand-built from the recordings’ own shapes: a top-level init, a task_started naming the
// task and the tool call that started it, a result, and the task’s task_notification.
test('#2182 with two ended turns each owning a task, a task’s end reaches its own turn alone', () => {
  const init = { type: 'system', subtype: 'init', session_id: 's1', parent_tool_use_id: null };
  const started = (/** @type {string} */ task) => ({ type: 'system', subtype: 'task_started', task_id: task, tool_use_id: `toolu_${task}` });
  const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok' };
  const notification = (/** @type {string} */ task) => ({
    type: 'system',
    subtype: 'task_notification',
    task_id: task,
    tool_use_id: `toolu_${task}`,
    status: 'completed',
  });
  const first = /** @type {any} */ (fakeCtx());
  first.checkpoint = () => {};
  first.job = () => {};
  first.live = {
    outlives: () => {},
    open: () => ({ ctx: Object.assign(/** @type {any} */ (fakeCtx()), { job: () => {}, checkpoint: () => {}, live: first.live }), settle: () => {} }),
    control: () => {},
    retiring: () => false,
    exited: () => {},
  };
  const read = Object.assign(() => {}, { holding: () => ({ subagents: 0, looping: false }), wrote: () => {} });
  const turns = /** @type {any} */ (
    liveTurns(
      { ctx: first, mapper: mapperFor(first), end: () => {} },
      { child: { stdin: { writableEnded: false } }, read, exited: Promise.resolve(), procs: {} },
    )
  );
  const play = (/** @type {any[]} */ events) => {
    for (const e of events) {
      turns.push(e);
      turns.read(e);
    }
  };
  play([init, started('A'), result]); // the first turn starts task A and ends
  play([init, started('B'), result]); // a turn the CLI starts itself starts task B and ends
  assert.equal(turns.earlier.length, 2, 'both kept: each owns a running task');
  const heard = turns.earlier.map(() => /** @type {string[]} */ ([]));
  turns.earlier.forEach((/** @type {any} */ m, /** @type {number} */ i) => {
    const push = m.push.bind(m);
    m.push = (/** @type {any} */ e) => {
      if (e.subtype === 'task_notification') heard[i].push(e.task_id);
      return push(e);
    };
  });
  play([notification('A')]);
  assert.deepEqual(heard, [['A'], []], 'A’s end reached the first turn alone');
  assert.equal(turns.earlier.length, 1, 'and the first turn, owning nothing now, is let go');
  play([notification('B')]);
  assert.deepEqual(heard, [['A'], ['B']]);
  assert.equal(turns.earlier.length, 0);
});
