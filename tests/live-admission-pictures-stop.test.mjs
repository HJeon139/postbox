// #2819: a review ask that enters a Claude Code process that outlived its turn reads its pictures before it writes to
// the process. A Stop pressed then reaches the process, as one after the write does: it is signaled and gone, and the
// ask is never written. Each read is held at the open of its picture’s file, so the Stop lands inside it, with no sleep.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test } from 'node:test';
import { pictureRoom } from './live-admission-pictures-room.mjs';
import { lines } from './live-admission-room.mjs';
import { sleep, until } from './live-process-room.mjs';
import { png } from './png.mjs';

/** Three pictures of different bytes, so each has a copy of its own to read. */
const THREE = { 'a.png': png(40, 30), 'b.png': png(41, 30), 'c.png': png(42, 30) };

/**
 * Holds the nth open of a review’s picture file (under its `.files` folder) in coder’s turn, or fails it.
 * @param {number} nth @param {{ fail?: boolean }} [o]
 */
function holdRead(nth, { fail = false } = {}) {
  /** @type {any} */
  let room = null;
  let n = 0;
  /** @type {() => void} */
  let entered = () => {};
  /** @type {() => void} */
  let release = () => {};
  const ready = new Promise((r) => (entered = () => r(undefined)));
  const gate = new Promise((r) => (release = () => r(undefined)));
  const real = fs.promises.open;
  // @ts-expect-error a stand-in that holds one read of the ask’s turn
  fs.promises.open = async (/** @type {any} */ p, /** @type {any[]} */ ...args) => {
    if (room?.rt.turns.has(room.se.id) && String(p).includes('.files/') && ++n === nth) {
      entered();
      if (fail) throw Object.assign(new Error('held read failed'), { code: 'EIO' });
      await gate;
    }
    return real(p, ...args);
  };
  syncBuiltinESMExports();
  return {
    before: (/** @type {any} */ r) => (room = r),
    ready,
    restore: () => {
      release();
      fs.promises.open = real;
      syncBuiltinESMExports();
    },
  };
}

/** The Stop reached the process: it was signaled, its record went at its exit (not the 15 s watchdog), and the ask was never written. @param {any} r */
async function endedByStop(r) {
  await until(() => r.killed.length > 0, 'the process was signaled');
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process is gone');
  await until(() => !r.rt.exiting.has(r.se.id), 'the stopped turn has exited');
  assert.equal(lines(r.spawned[0]).length, 1, 'the ask was never written into the process');
  assert.equal(r.rt.turns.has(r.se.id), false, 'no turn runs');
}

for (const [what, figures, nth] of /** @type {const} */ ([
  ['the only picture', { 'chart.png': png(40, 30) }, 1],
  ['the first of three pictures', THREE, 1],
  ['the last of three pictures', THREE, 3],
])) {
  test(`#2819 a Stop while the ask’s turn reads ${what} ends the reviewer’s live process`, { timeout: 30_000 }, async () => {
    const hold = holdRead(nth);
    try {
      const r = await pictureRoom(figures, { before: hold.before });
      await hold.ready;
      r.rt.stop(r.se.id, { by: 'you' });
      hold.restore();
      await endedByStop(r);
      assert.equal(r.spawned.length, 1, 'no second process');
    } finally {
      hold.restore();
    }
  });
}

test('#2819 a Stop as the ask’s turn begins, before any picture is read, ends the reviewer’s live process', { timeout: 30_000 }, async () => {
  /** @type {any} */
  let room = null;
  const r = await pictureRoom(
    { 'chart.png': png(40, 30) },
    {
      before: (x) => {
        room = x;
        const begin = x.rt.running.begin.bind(x.rt.running);
        // The Stop runs in a microtask queued as coder’s turn begins: after its start, before its first await.
        x.rt.running.begin = (/** @type {any} */ turn) => {
          begin(turn);
          if (turn.sessionId === x.se.id) queueMicrotask(() => room.rt.stop(room.se.id, { by: 'you' }));
        };
      },
    },
  );
  await endedByStop(r);
});

test('#2819 two Stops while the ask’s turn reads its picture signal the process once', { timeout: 30_000 }, async () => {
  const hold = holdRead(1);
  try {
    const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
    await hold.ready;
    r.rt.stop(r.se.id, { by: 'you' });
    r.rt.stop(r.se.id, { by: 'you' });
    hold.restore();
    await endedByStop(r);
    await sleep(50);
    assert.equal(r.killed.length, 1, 'one signal');
  } finally {
    hold.restore();
  }
});

test('#2819 a message sent right after a Stop during the read starts at the stopped process’s exit, in a process of its own', { timeout: 30_000 }, async () => {
  const hold = holdRead(1);
  try {
    const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
    await hold.ready;
    r.rt.stop(r.se.id, { by: 'you' });
    r.rt.sendMessage(r.t.id, { text: '@coder are you there?' });
    hold.restore();
    await until(() => r.spawned.length === 2, 'the message started a process of its own');
    assert.equal(r.killed.length > 0, true, 'the stopped process was signaled first');
    assert.match(r.spawned[1].stdin, /are you there\?/);
    assert.equal(lines(r.spawned[0]).length, 1, 'nothing more was written into the stopped process');
  } finally {
    hold.restore();
  }
});

test('#2819 a picture read that fails, with no Stop, still writes the ask into the live process', { timeout: 30_000 }, async () => {
  const hold = holdRead(1, { fail: true });
  try {
    const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
    await until(() => lines(r.spawned[0]).length === 2, 'the ask was written into the running process');
    assert.deepEqual(r.killed, [], 'nothing signaled the process');
    assert.match(lines(r.spawned[0])[1], /chart\.png/);
    r.go();
    await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited');
  } finally {
    hold.restore();
  }
});

test('#2819 a Stop during the read, after the reviewer’s process has exited and its record gone, signals nothing', { timeout: 30_000 }, async () => {
  const hold = holdRead(1);
  try {
    const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
    await hold.ready;
    // Its background job ends and the process exits on its own while the ask’s turn still reads its picture.
    r.go();
    await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process exited and its record went');
    assert.equal(r.rt.turns.has(r.se.id), true, 'the ask’s turn still reads its picture');
    // Its group ID now names another process, a stand-in that records whether it was ended.
    const other = { pid: r.children[0].pid, ended: false, emit() {} };
    r.children[0] = other;
    r.rt.stop(r.se.id, { by: 'you' });
    hold.restore();
    await until(() => !r.rt.turns.has(r.se.id) && !r.rt.exiting.has(r.se.id), 'the stopped turn has ended');
    await sleep(50);
    assert.deepEqual(r.killed, [], 'nothing was signaled');
    assert.equal(other.ended, false, 'the process that took its group ID runs on');
    assert.equal(lines(r.spawned[0]).length, 1, 'the ask was never written');
  } finally {
    hold.restore();
  }
});

test('#2819 a Stop during the read hands the process the jobs the person keeps', { timeout: 30_000 }, async () => {
  const hold = holdRead(1);
  try {
    const r = await pictureRoom({ 'chart.png': png(40, 30) }, { before: hold.before });
    await hold.ready;
    const { control } = r.rt.running.executionOf(r.se.id);
    const stop = control.stop;
    /** @type {any[][]} */
    const kept = [];
    control.stop = (/** @type {any[]} */ keep) => {
      kept.push(keep);
      return stop(keep);
    };
    r.rt.stop(r.se.id, { by: 'you', jobs: 'keep' });
    hold.restore();
    await endedByStop(r);
    assert.equal(kept.length, 1, 'one stop reached the process');
    assert.equal(kept[0].length, 1, 'with its background job kept');
    assert.ok(kept[0][0].id && kept[0][0].command, 'named by its ID and command');
  } finally {
    hold.restore();
  }
});

test('#2819 a Stop after the ask is written signals the process once', { timeout: 30_000 }, async () => {
  const r = await pictureRoom({ 'chart.png': png(40, 30) });
  await until(() => lines(r.spawned[0]).length === 2, 'the ask was written into the running process');
  r.rt.stop(r.se.id, { by: 'you' });
  await until(() => r.rt.running.executionOf(r.se.id) === undefined, 'the process is gone');
  await sleep(50);
  assert.equal(r.killed.length, 1, 'one signal');
});
