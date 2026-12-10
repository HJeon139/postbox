// #1975, slice 2, part 2b-i: a room whose @coder’s Claude Code process outlived its first turn, for the admission
// tests (live-admission, live-admission-waits). The stand-in CLI plays delivery-routes’ scenarioa-prime-framing1-plain-
// postresult (2.1.296), in which a message was written after the first result while a background job ran, and the CLI
// took it as a turn of its own (init 13, its replay 16, its result 19) before reporting the job (init 23, result 25).

import assert from 'node:assert/strict';
import { room, sleep, until } from './live-process-room.mjs';

export const RECORDING = 'delivery-routes/scenarioa-prime-framing1-plain-postresult';

/** The first turn ended at its result (line 12) with its job running, the stand-in held there until `go`. */
export async function idleProcess() {
  let go = () => {};
  const resume = new Promise((r) => {
    go = () => r(undefined);
  });
  const r = room([RECORDING, 'block'], { pauseAfter: 12, resume });
  r.rt.sendMessage(r.t.id, { text: '@coder run the job in the background' });
  await until(() => r.rt.running.executionOf(r.se.id)?.outlived === true && r.spawned[0]?.paused, 'the first turn ended with its process running on');
  return { ...r, go };
}

export const lines = (/** @type {any} */ run) => run.stdin.split('\n').filter(Boolean);

/** A message that can’t enter waits: nothing more is written, and it starts its own process at the exit. */
export async function waits(/** @type {(r: any) => void} */ change, /** @type {any} */ message = { kind: 'user', text: 'And then this.' }) {
  const r = await idleProcess();
  change(r);
  r.rt.turnService.run(r.se.id, message);
  await sleep(30);
  assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the running process');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn began');
  // Kept out by the check before its turn, not refused at the write after it (found in review of #2172).
  assert.notEqual(r.rt.running.executionOf(r.se.id)?.refused, true, 'the check kept it out, not the write');
  r.go();
  await until(() => r.spawned.length === 2, 'it started a process of its own at the exit');
}
