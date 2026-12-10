// #2182, item 3 (SF7; the owner’s choice in the room, 10 December 2026): a Stop of a Claude Code process that runs on
// with no turn in it puts a line under the reply of the last turn the process ran, once it has exited: “Background
// work stopped by you at 10:41”, or who else stopped it. That reply stays done. A shutdown marks nothing: the restart’s
// wake tells the agent instead. Through the turn path, with background-done (2.1.296) held between turns, past its
// first result (32) and before the job’s end (34), and monitor (2.1.296), whose ticks are turns the CLI starts itself.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stopIdleProcess } from '../server/live-stop.mjs';
import { stopTurns } from '../server/turn-stop.mjs';
import { room, until } from './live-process-room.mjs';
import { eio } from './outage-log.mjs';

/** The room between turns, held after `line` of `recording`. */
async function between(recording = 'background-done', line = 33) {
  const r = room([recording, 'block'], { pauseAfter: line, resume: new Promise(() => {}) });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused && !r.rt.turns.has(r.se.id), 'between turns');
  return r;
}

const replies = (/** @type {any} */ r) => r.store.items(r.t.id).filter((/** @type {any} */ i) => i.kind === 'agent');

for (const [by, stop] of /** @type {[string, (r: any) => unknown][]} */ ([
  ['you', (r) => r.rt.stop(r.se.id, { by: 'you', jobs: 'stop' })],
  ['you', (r) => r.rt.requestStop(r.se.id, { jobs: 'stop' })], // the agent’s menu
  ['clock', (r) => r.rt.stop(r.se.id, { by: 'clock', jobs: 'stop' })],
  ['store', (r) => r.store.fail(eio())],
]))
  test(`#2182 an idle Stop by ${by} marks the process’s last reply once it has exited, and the reply stays done`, { timeout: 15_000 }, async () => {
    const r = await between();
    const before = Date.now();
    stop(r);
    await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
    const last = r.rt.store.pending
      .items(r.t.id)
      .filter((/** @type {any} */ i) => i.kind === 'agent')
      .at(-1);
    assert.equal(last?.status, 'done', 'the reply was done, and stays done');
    assert.equal(last?.processStopped?.by, by);
    assert.ok(last.processStopped.at >= before);
  });

test('#2182 a shutdown marks no reply: the restart’s wake tells the agent', { timeout: 15_000 }, async () => {
  const r = await between();
  await stopTurns(r.rt, { graceMs: 200 });
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  assert.ok(replies(r).every((/** @type {any} */ i) => !i.processStopped));
});

test('#2182 the mark goes under the newest reply the process gave, a turn of the CLI’s own included', { timeout: 15_000 }, async () => {
  // Held after the monitor’s second tick’s result (96): its first tick posted a reply of its own.
  const r = await between('monitor', 96);
  const all = replies(r);
  assert.ok(all.length >= 2, `the first turn’s reply and a tick’s: ${all.length}`);
  r.rt.stop(r.se.id, { by: 'you', jobs: 'stop' });
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  const marked = replies(r).filter((/** @type {any} */ i) => i.processStopped);
  assert.deepEqual(
    marked.map((/** @type {any} */ i) => i.id),
    [replies(r).at(-1).id],
    'only the newest',
  );
});

test('#2182 an idle Stop that doesn’t say who stopped it is refused, so no one is credited with it by mistake', { timeout: 15_000 }, async () => {
  const r = await between();
  assert.throws(() => stopIdleProcess(r.rt, r.se.id, /** @type {any} */ ({ jobs: 'stop' })), /needs who stopped the process/);
  assert.equal(/** @type {any} */ (r.rt.running.executionOf(r.se.id)).retiring, false, 'nothing was stopped');
});
