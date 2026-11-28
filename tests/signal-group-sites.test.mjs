// #2036: the server’s group signals that take an id they didn’t spawn go through the shared guard. A group id read
// from ps (process-group.mjs’s signalPgid, the host daemon’s signal) that can’t be a child’s is refused, signals
// nothing, and says so where a person reads it. Every case passes a fake kill, never the real process.kill.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signalGroup, signalPgid } from '../server/adapters/process-group.mjs';
import { signal } from '../server/remote/host/daemon-kill.mjs';

const BAD = [0, 1, -1, -2, Number.NaN, 1.5, 2 ** 31, undefined, null];

/** A kill that records each call and reaches no process. */
function fakeKill() {
  /** @type {[number, unknown][]} */
  const calls = [];
  return { calls, kill: (/** @type {number} */ pid, /** @type {unknown} */ sig) => calls.push([pid, sig]) };
}

test('signalPgid refuses a group id from ps that can’t be a child’s, and signals nothing', () => {
  const { calls, kill } = fakeKill();
  for (const bad of BAD) assert.equal(signalPgid(/** @type {any} */ (bad), 'SIGKILL', kill), false, `refuses ${String(bad)}`);
  assert.deepEqual(calls, []);
  assert.equal(signalPgid(12345, 'SIGKILL', kill), true);
  assert.deepEqual(calls, [[-12345, 'SIGKILL']]);
});

test('the host daemon refuses a group id from ps that can’t be a child’s, signals nothing, and logs why', () => {
  const { calls, kill } = fakeKill();
  /** @type {string[]} */
  const lines = [];
  const d = /** @type {any} */ ({ kill, log: (/** @type {string} */ line) => lines.push(line) });
  for (const bad of BAD) signal(d, /** @type {any} */ (bad), 'SIGTERM', 't1');
  assert.deepEqual(calls, []);
  assert.equal(lines.length, BAD.length);
  for (const line of lines) assert.match(line, /^Didn’t send SIGTERM to turn t1’s group: .* can’t be a process group of its own\.$/);
  signal(d, 12345, 'SIGTERM', 't1');
  assert.deepEqual(calls, [[-12345, 'SIGTERM']]);
  assert.equal(lines.at(-1), 'Sent SIGTERM to turn t1’s group 12345.');
});

test('signalGroup signals a child with a bad pid itself, never a group', () => {
  const { calls, kill } = fakeKill();
  for (const pid of [0, 1, -5]) {
    /** @type {unknown[]} */
    const own = [];
    const child = { pid, kill: (/** @type {unknown} */ sig) => own.push(sig) && true };
    assert.equal(signalGroup(child, 'SIGINT', kill), true);
    assert.deepEqual(own, ['SIGINT'], `pid ${pid}: the child itself`);
  }
  assert.deepEqual(calls, []);
});
