// #1975, slice 2, part 2b-i, found in the integrator’s review of #2172: a message written into an idle Claude Code
// process, then stopped by the person before its turn starts. The Stop ends the process, and the message mustn’t run
// again in a new one: put back as never taken, it would undo the person’s Stop. On the idle room live-admission-room.mjs
// describes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './claude-stdin-fixture.mjs';
import { idleProcess, lines, RECORDING } from './live-admission-room.mjs';
import { room, sleep, until } from './live-process-room.mjs';

test('#1975 a Stop after the write, before the message’s turn starts, stops it: no new process runs it again', { timeout: 15_000 }, async () => {
  const r = await idleProcess();
  r.rt.sendMessage(r.t.id, { text: '@coder please acknowledge' });
  await until(() => lines(r.spawned[0]).length === 2, 'it was written into the running process');
  r.rt.stop(r.se.id, { by: 'you' });
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the Stop ended the process');
  await sleep(50);
  assert.equal(r.spawned.length, 1, 'no second process runs the stopped message');
  assert.equal(r.rt.turns.has(r.se.id), false);
  const waiting = r.rt.delivery.inbox(r.se.id).filter((/** @type {any} */ e) => e.state === 'waiting');
  assert.equal(waiting.length, 0, 'nothing of it waits again');
});

test('#1975 a Stop after the message’s turn began, before its replay, stops it too: no new process runs it again', { timeout: 15_000 }, async () => {
  const recording = fixture(RECORDING);
  let go = () => {};
  const resume = new Promise((done) => {
    go = () => done(undefined);
  });
  // The written message’s turn sends its init (13), and the CLI goes no further: no replay (16).
  const r = room([recording.slice(0, 15), 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  r.rt.sendMessage(r.t.id, { text: '@coder please acknowledge' });
  await until(() => lines(r.spawned[0]).length === 2, 'it was written into the running process');
  go();
  await until(() => r.rt.turns.has(r.se.id) && !r.spawned[0].paused, 'its turn began');
  await sleep(20);
  r.rt.stop(r.se.id, { by: 'you' });
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the Stop ended the process');
  await sleep(50);
  assert.equal(r.spawned.length, 1, 'no second process runs the stopped message');
});
