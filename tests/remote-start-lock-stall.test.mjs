// The start lock when its taker stalls between making it and writing its record (#2812; designs/architecture/remote-hosts.md,
// “Locks on the host”). Two takeLock calls in this process stand for two attaches, told apart by their records and by
// process.pid, which each sees as its own. The stall is forced from the taker’s write of its record: the other attach
// takes the lock there, with its clock past LOCK_STALE_MS, as a stall that long leaves it.

import assert from 'node:assert/strict';
import fs, { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropLock, LOCK_STALE_MS, takeLock } from '../server/remote/host/daemon.mjs';

const BOOT = 'b';
const rec = (/** @type {number} */ pid) => JSON.stringify({ pid, bootId: BOOT, startTime: pid });
/** Both attaches are alive. */
const proc = { bootId: () => BOOT, startTime: (/** @type {number} */ pid) => pid, sameProcess: (/** @type {any} */ r) => r.pid === 910 || r.pid === 920 };

/** Runs `f` as the process with PID `pid`, as far as process.pid says. @template T @param {number} pid @param {() => T} f */
function asPid(pid, f) {
  const real = Object.getOwnPropertyDescriptor(process, 'pid');
  Object.defineProperty(process, 'pid', { ...real, value: pid });
  try {
    return f();
  } finally {
    Object.defineProperty(process, 'pid', /** @type {PropertyDescriptor} */ (real));
  }
}

/**
 * Runs `stalled` once, just before the first write of `record`, the taker’s own record; `then` decides what that write
 * does next: the real write, or a throw. restore() puts the real writeFileSync back.
 * @param {string} record @param {() => void} stalled @param {'write' | 'fail'} [then]
 */
function stallBefore(record, stalled, then = 'write') {
  const real = fs.writeFileSync;
  let fired = false;
  fs.writeFileSync = (/** @type {any[]} */ ...args) => {
    if (!fired && args[1] === record) {
      fired = true;
      stalled();
      if (then === 'fail') throw Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
    }
    return real(.../** @type {Parameters<typeof real>} */ (args));
  };
  syncBuiltinESMExports();
  return {
    restore() {
      fs.writeFileSync = real;
      syncBuiltinESMExports();
    },
  };
}

function room() {
  const root = mkdtempSync(join(tmpdir(), 'pb-stall-'));
  return { root, lock: join(root, 'start.lock'), done: () => rmSync(root, { recursive: true, force: true }) };
}

/** The other attach, 920, whose clock is past LOCK_STALE_MS, as it is after a stall that long. */
const other = (/** @type {string} */ lock) => asPid(920, () => takeLock(lock, rec(920), () => Date.now() + LOCK_STALE_MS + 1000, proc));

test('an attach stalled between making the start lock and writing its record past LOCK_STALE_MS: only one attach holds the lock', () => {
  const r = room();
  /** @type {boolean | null} */
  let yTook = null;
  const hook = stallBefore(rec(910), () => (yTook = other(r.lock)));
  try {
    const xTook = asPid(910, () => takeLock(r.lock, rec(910), Date.now, proc));
    assert.equal(yTook !== null, true, 'the stall was forced');
    assert.notEqual(xTook && yTook, true, `both attaches hold the lock (X ${xTook}, Y ${yTook})`);
    const holder = xTook ? rec(910) : rec(920);
    assert.equal(readFileSync(join(r.lock, 'owner'), 'utf8'), holder, 'the lock’s record is its holder’s');
    dropLock(r.lock, holder);
    assert.deepEqual(readdirSync(r.root), [], 'nothing is left');
  } finally {
    hook.restore();
    r.done();
  }
});

test('an attach stalled before its record whose write then fails leaves the next attach’s lock in place', () => {
  const r = room();
  /** @type {boolean | null} */
  let yTook = null;
  const hook = stallBefore(rec(910), () => (yTook = other(r.lock)), 'fail');
  try {
    assert.throws(() => asPid(910, () => takeLock(r.lock, rec(910), Date.now, proc)), /ENOENT/);
    assert.equal(yTook, true, 'the other attach took the lock while this one stalled');
    assert.equal(readFileSync(join(r.lock, 'owner'), 'utf8'), rec(920), 'and still holds it');
  } finally {
    hook.restore();
    r.done();
  }
});
