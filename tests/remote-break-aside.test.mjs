// A break lock set aside with no record, as a process killed partway through removing it leaves one (#2812;
// designs/architecture/remote-hosts.md, “Locks on the host”): it holds nothing, so an attach breaks a dead start lock
// past it, and a serve a dead daemon.pid, at once. One whose record is there but can’t be read still holds.

import assert from 'node:assert/strict';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropLock, takeDaemonLock, takeLock } from '../server/remote/host/daemon.mjs';

const BOOT = 'b';
const rec = (/** @type {number} */ pid) => JSON.stringify({ pid, bootId: BOOT, startTime: pid });

test('an attach breaks a dead start lock past a break lock set aside with no record, and removes that one', () => {
  const root = mkdtempSync(join(tmpdir(), 'pb-aside-'));
  try {
    const lock = join(root, 'start.lock');
    mkdirSync(lock);
    writeFileSync(join(lock, 'owner'), rec(900));
    // Its remover was killed after removing its record, before removing the folder: so it’s new, too.
    mkdirSync(`${lock}.break.gone.4321`);
    const proc = { bootId: () => BOOT, startTime: (/** @type {number} */ p) => p, sameProcess: (/** @type {any} */ r) => r.pid === 910 };
    assert.equal(takeLock(lock, rec(910), Date.now, proc), true, 'the attach took the start lock at once');
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), rec(910));
    dropLock(lock, rec(910));
    assert.deepEqual(readdirSync(root), [], 'the one set aside went with the break');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a serve takes a dead daemon.pid past a daemon.pid.break set aside with no record', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pb-aside-'));
  try {
    writeFileSync(join(dir, 'daemon.pid'), JSON.stringify({ pid: 999_999, bootId: BOOT, startTime: 1 }));
    mkdirSync(join(dir, 'daemon.pid.break.gone.4321'));
    const proc = { bootId: () => BOOT, startTime: () => 55, sameProcess: () => false };
    const a = takeDaemonLock(dir, proc);
    assert.equal(a.held, true, a.held ? '' : a.why);
    assert.equal(JSON.parse(readFileSync(join(dir, 'daemon.pid'), 'utf8')).startTime, 55);
    if (a.held) a.release();
    assert.deepEqual(readdirSync(dir), [], 'nothing is left');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a break lock set aside whose record is there but can’t be read still holds: the attach waits', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pb-aside-'));
  try {
    const lock = join(root, 'start.lock');
    mkdirSync(lock);
    writeFileSync(join(lock, 'owner'), rec(900));
    // A live breaker’s break lock, set aside by another that found it stale a moment before it was taken.
    const aside = `${lock}.break.gone.live`;
    mkdirSync(aside);
    writeFileSync(join(aside, 'owner'), rec(920));
    const read = fs.readFileSync;
    t.mock.method(fs, 'readFileSync', (/** @type {any[]} */ ...a) => {
      if (a[0] === `${aside}/owner`) throw Object.assign(new Error('EMFILE: too many open files'), { code: 'EMFILE' });
      return Reflect.apply(read, fs, a);
    });
    syncBuiltinESMExports();
    const proc = { bootId: () => BOOT, startTime: (/** @type {number} */ p) => p, sameProcess: (/** @type {any} */ r) => r.pid === 910 || r.pid === 920 };
    let taken;
    try {
      taken = takeLock(lock, rec(910), Date.now, proc);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(taken, false, 'the attach waits for the live breaker');
    assert.equal(existsSync(aside), true, 'the live breaker’s break lock stays aside');
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), rec(900), 'the dead start lock is left for a later try');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
