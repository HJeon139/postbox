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

// A turn the CLI starts while a Postbox turn holds the agent waits, and is read once that turn ends (resume, #2791):
// a task it starts is still its own, and the task’s end reaches it, read in the stream’s order. The turn starts the
// recording’s Monitor (its call, line 58, task_started, 63, and result, 64), which ends at 133; the inits and results
// around it are hand-built as above, and live.open answers 'busy' until the turn that held the agent has ended.
const MONITOR = [STREAM[57], STREAM[62], STREAM[63]];
const MONITOR_ENDS = STREAM[132];
const init = { type: 'system', subtype: 'init', session_id: 's1', parent_tool_use_id: null };
const result = { type: 'result', subtype: 'success', is_error: false, result: 'ok' };

/**
 * A process whose first turn has ended, and whose next turn of the CLI’s own waits until resume(). `procs`: how its
 * process groups are listed and signaled; `control`: what it registers with the runtime.
 * @param {{ pid?: number, procs?: any }} [o]
 */
function waitingTurns({ pid, procs = {} } = {}) {
  const control = /** @type {any} */ ({});
  const jobs = /** @type {[string, string][]} */ ([]);
  const first = /** @type {any} */ (fakeCtx());
  first.checkpoint = () => {};
  first.job = () => {};
  let busy = true;
  first.live = {
    outlives: () => {},
    open: () => {
      if (busy) return 'busy';
      const ctx = Object.assign(/** @type {any} */ (fakeCtx()), { checkpoint: () => {}, live: first.live });
      ctx.job = (/** @type {any} */ j) => jobs.push([j.id, j.state]);
      return { ctx, settle: () => {} };
    },
    control: (/** @type {any} */ c) => Object.assign(control, c),
    retiring: () => false,
    exited: () => {},
  };
  const read = Object.assign(() => {}, { holding: () => ({ subagents: 0, looping: false }), wrote: () => {} });
  const turns = /** @type {any} */ (
    liveTurns(
      { ctx: first, mapper: mapperFor(first), end: () => {} },
      { child: { pid, stdin: { writableEnded: false } }, read, exited: Promise.resolve(), procs },
    )
  );
  const play = (/** @type {any[]} */ events) => {
    for (const e of events) {
      turns.push(e);
      turns.read(e);
    }
  };
  play([init, result]); // the first turn ends, its process running on
  return {
    turns,
    play,
    jobs,
    control,
    /** The turn that held the agent ends: the waiting one opens and is read. */
    resume: () => {
      busy = false;
      turns.resume();
    },
  };
}

test('#2791 a task that a waiting turn of the CLI’s starts reaches that turn when it ends, after the turn has been read', () => {
  const w = waitingTurns();
  w.play([init, ...MONITOR, result]);
  assert.equal(w.turns.waiting?.length, 5, 'the turn waits');
  w.resume();
  w.play([MONITOR_ENDS]);
  assert.deepEqual(w.jobs, [
    ['b8cg1m6u6', 'running'],
    ['b8cg1m6u6', 'done'],
  ]);
});

test('#2791 a task that starts and ends inside a waiting turn of the CLI’s is no longer held once that turn is read', () => {
  const w = waitingTurns();
  w.play([init, ...MONITOR, MONITOR_ENDS, result]);
  w.resume();
  assert.deepEqual(w.jobs, [
    ['b8cg1m6u6', 'running'],
    ['b8cg1m6u6', 'done'],
  ]);
  assert.equal(w.turns.owner.size, 0, 'no task is listed as running');
  assert.equal(w.turns.earlier.length, 0, 'and no ended turn is kept for one');
});

test('#2791 a waiting turn of the CLI’s waits on, with all it said, while another Postbox turn holds the agent', () => {
  const w = waitingTurns();
  w.play([init, ...MONITOR, result]);
  w.turns.resume(); // the turn that held the agent ended, and a queued message’s turn holds it now
  assert.equal(w.turns.waiting?.length, 5, 'nothing it said is dropped');
  w.resume();
  assert.deepEqual(w.jobs, [['b8cg1m6u6', 'running']]);
  assert.equal(w.turns.waiting, null);
});

// Its group ID may name another process once it has closed, so a job’s own Stop finds nothing to signal, while a turn of
// the CLI’s waits and keeps its record (designs/architecture/background-processes.md, “One that starts while a Postbox
// turn holds the agent”). The listing still shows the job’s tool shell under that group, as `ps` would for the process
// that took it.
test('#2791 a job’s Stop after the process closed, while a turn of the CLI’s waits, signals nothing', async () => {
  const signals = /** @type {any[]} */ ([]);
  const procs = {
    kill: (/** @type {number} */ id, /** @type {any} */ sig) => signals.push([id, sig]),
    list: async () => [
      { pid: 4242, ppid: 1, pgid: 4242, command: 'claude' },
      { pid: 4300, ppid: 4242, pgid: 4300, command: "/bin/zsh -c 'eval 'sleep 5' < /dev/null && pwd -P'" },
    ],
    graceMs: 1,
  };
  const w = waitingTurns({ pid: 4242, procs });
  w.play([init, ...MONITOR]);
  assert.equal(w.turns.close(0, ''), true, 'the record stays for the waiting turn');
  assert.equal(await w.control.stopJob({ id: 'b8cg1m6u6', command: 'sleep 5' }), null, 'nothing found to stop');
  assert.deepEqual(signals, [], 'and nothing signaled');
});
