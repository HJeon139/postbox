// When a Claude Code turn on a host ends with its jobs left running (server/adapters/claude-host-jobs.mjs, #1614): only
// once the model has replied and everything listed is a shell job Postbox has a record of. The room’s side of it is
// tests/remote-turns-jobs.test.mjs.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { hostJobs } from '../server/adapters/claude-host-jobs.mjs';

const RESULT = { type: 'result', subtype: 'success', is_error: false };
const listed = (/** @type {string[]} */ ...ids) => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: ids.map((id) => ({ task_id: id, task_type: 'local_bash' })),
});
const call = (/** @type {string} */ name) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'tu', name, input: {} }] } });

/** A turn whose jobs on record are `ids`, what the host was asked to keep, and what was recorded of each job. */
function turn(ids = ['b1']) {
  let running = ids.map((id) => ({ id, command: `run ${id}` }));
  /** @type {any[]} */
  const asked = [];
  /** @type {any[]} */
  const jobs = [];
  const child = Object.assign(new EventEmitter(), {
    signalCode: /** @type {string | null} */ (null),
    keepJobs: (/** @type {any[]} */ keep, /** @type {number} */ at) => asked.push([...keep.map((j) => j.id), at]),
  });
  const abort = new AbortController();
  const ctx = {
    signal: abort.signal,
    runningJobs: () => running,
    job: (/** @type {any} */ j) => {
      jobs.push(j);
      running = running.filter((x) => x.id !== j.id);
    },
  };
  const t = hostJobs({ ctx, child });
  let next = 0;
  /** Each event as the host sends it: a line that ends ten bytes after the last. */
  const read = (/** @type {any[]} */ ...events) => {
    for (const _ of events) child.emit('applied', { next: (next += 10), text: '{}' });
    for (const e of events) {
      t.read(e);
      t.line();
    }
  };
  const start = (/** @type {string} */ id) => {
    running = [...running, { id, command: `run ${id}` }];
  };
  return { asked, jobs, child, abort, t, read, start };
}

test('the turn ends once the model has replied and its shell job is listed, whichever comes first, as far as that line', () => {
  const a = turn();
  a.read(listed('b1'), RESULT);
  assert.deepEqual(a.asked, [['b1', 20]]);
  // Until the host answers, each later line is another chance, since it does nothing for a turn that has gone on.
  a.read({ type: 'system', subtype: 'task_summary' });
  assert.deepEqual(a.asked.at(-1), ['b1', 30]);
  a.child.emit('jobs', [{ id: 'b1', state: 'running' }]);
  a.read(RESULT);
  assert.equal(a.asked.length, 2);
  const b = turn();
  b.read(RESULT, listed('b1'));
  assert.deepEqual(b.asked, [['b1', 20]]);
});

test('a model at work again after its result isn’t cut off, until its next result', () => {
  const x = turn();
  x.read(RESULT, { type: 'assistant', message: { content: [{ type: 'text', text: 'One more thing.' }] } }, listed('b1'));
  assert.deepEqual(x.asked, []);
  x.read(RESULT);
  assert.deepEqual(x.asked, [['b1', 40]]);
});

test('a pending wakeup keeps the turn: only the CLI can start it', () => {
  for (const wakeup of [call('ScheduleWakeup'), { type: 'command_lifecycle', state: 'started', wakeup_source: 'loop_wakeup' }]) {
    const x = turn();
    x.read(listed('b1'), wakeup, RESULT);
    assert.deepEqual(x.asked, []);
  }
});

test('a listed job with no record here keeps the turn: nothing could name it, or wake its agent', () => {
  const x = turn(['b1']);
  x.read(listed('b1', 'b2'), RESULT);
  assert.deepEqual(x.asked, []);
});

test('lines that came together are each judged at their own place: the host can tell an old one from where the turn is', () => {
  const x = turn();
  x.read(listed('b1'), RESULT, { type: 'system', subtype: 'init' });
  assert.deepEqual(x.asked, [['b1', 20]], 'not 30, which is where a turn of the CLI’s own has begun');
  // node:readline splits a line at a lone CR and at two Unicode separators too, which JSON leaves in a string.
  const y = turn();
  y.child.emit('applied', { next: 10, text: `{"a":"${String.fromCharCode(0x2028)}"}` });
  y.child.emit('applied', { next: 20, text: '{}' });
  y.child.emit('applied', { next: 30, text: '{}\r' });
  y.child.emit('applied', { next: 40, text: 'not an event' });
  y.t.line();
  y.t.read(listed('b1'));
  y.t.line();
  y.t.read(RESULT);
  y.t.line();
  y.t.line();
  // A \r before the line’s own \n is one break, and a line that’s no event is still where the turn has been read to.
  y.t.line();
  assert.deepEqual(y.asked, [
    ['b1', 20],
    ['b1', 30],
    ['b1', 40],
  ]);
});

test('a turn read again after a restart asks for a job it comes to later, though the host has answered for an earlier one', () => {
  const x = turn(['b1']);
  x.read(listed('b1'), RESULT);
  x.child.emit('jobs', [{ id: 'b1', state: 'running' }]);
  x.start('b2');
  x.read(listed('b1', 'b2'), RESULT);
  assert.deepEqual(x.asked, [['b1', 20]], 'not while one listed has no running record');
  x.read(listed('b2'), RESULT);
  assert.deepEqual(x.asked.at(-1), ['b2', 60]);
});

test('the host’s answer records each job as left running, whatever it says of it: one end, one wake', () => {
  const x = turn(['b1', 'b2']);
  x.read(listed('b1', 'b2'), RESULT);
  x.child.emit('jobs', [
    { id: 'b1', state: 'running' },
    { id: 'b2', state: 'ended' },
  ]);
  const both = ['b1', 'b2'].map((id) => ({ id, kept: true, onHost: true }));
  assert.deepEqual(x.jobs, both);
  x.child.signalCode = 'SIGKILL';
  x.t.closed();
  assert.deepEqual(x.jobs, both, 'the close adds nothing to what the host answered');
});

test('a turn the host ended before its answer came records its jobs as left running, and one that ended by itself doesn’t', () => {
  const x = turn();
  x.read(listed('b1'), RESULT);
  x.child.signalCode = 'SIGKILL';
  x.t.closed();
  assert.deepEqual(x.jobs, [{ id: 'b1', kept: true, onHost: true }]);
  const own = turn();
  own.read(listed('b1'), RESULT);
  own.t.closed();
  assert.deepEqual(own.jobs, []);
});

test('Stop keeps nothing, whenever it came: before the request, before its answer, or with no answer', () => {
  const before = turn();
  before.abort.abort();
  before.read(listed('b1'), RESULT);
  assert.deepEqual(before.asked, []);
  const after = turn();
  after.read(listed('b1'), RESULT);
  after.abort.abort();
  after.child.emit('jobs', [{ id: 'b1', state: 'running' }]);
  assert.deepEqual(after.jobs, []);
  const never = turn();
  never.read(listed('b1'), RESULT);
  never.abort.abort();
  never.child.signalCode = 'SIGKILL';
  never.t.closed();
  assert.deepEqual(never.jobs, []);
});
