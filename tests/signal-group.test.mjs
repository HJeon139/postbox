// #2036: one guard in front of every process-group signal. A group id that isn’t an integer from 2 to 2^31 - 1 is
// refused and nothing is sent: kill(-1) reaches every process of this user, kill(0) and kill(-0) this process’s own
// group. Every case passes a fake kill that records its calls, never the real process.kill.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { signalGroupId } from '../shared/signal-group.mjs';

/** A kill that records each call and reaches no process. */
function fakeKill() {
  /** @type {[number, string | number][]} */
  const calls = [];
  return { calls, kill: (/** @type {number} */ pid, /** @type {string | number} */ signal) => calls.push([pid, signal]) };
}

test('a group id that can’t be a child’s is refused, and nothing is signaled', () => {
  const { calls, kill } = fakeKill();
  for (const bad of [0, 1, -1, -2, Number.NaN, 1.5, 2 ** 31, Number.POSITIVE_INFINITY, undefined, null, '12345', process.pid]) {
    assert.equal(signalGroupId(/** @type {any} */ (bad), 'SIGKILL', kill), false, `refuses ${String(bad)}`);
  }
  assert.deepEqual(calls, []);
});

test('a child’s group id is signaled as a group, through the kill given', () => {
  const { calls, kill } = fakeKill();
  for (const id of [2, 12345, 2 ** 31 - 1]) assert.equal(signalGroupId(id, 'SIGTERM', kill), true);
  assert.deepEqual(calls, [
    [-2, 'SIGTERM'],
    [-12345, 'SIGTERM'],
    [-(2 ** 31 - 1), 'SIGTERM'],
  ]);
});

test('an error from kill, such as a group that has gone, reaches the caller', () => {
  const kill = () => {
    throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
  };
  assert.throws(() => signalGroupId(12345, 'SIGKILL', kill), { code: 'ESRCH' });
});

test('the guard won’t run without the kill it signals through', () => {
  assert.throws(() => signalGroupId(12345, 'SIGKILL', /** @type {any} */ (undefined)), /needs the kill/);
});
