// Break locks on a host when three processes meet in one break (#2702; designs/architecture/remote-hosts.md, “Locks on
// the host”). Each process is a takeLock or takeDaemonLock call, or its lock on disk, told apart by its record; the
// order of events is forced from proc.sameProcess, which a breaker calls as it judges a record, and proc.paused, which
// it calls while it holds its break lock, between finding a lock stale and removing it.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropLock, takeDaemonLock, takeLock } from '../server/remote/host/daemon.mjs';

const BOOT = 'b';
const rec = (/** @type {number} */ pid) => JSON.stringify({ pid, bootId: BOOT, startTime: pid });
const hold = (/** @type {string} */ dir, /** @type {number} */ pid) => {
  mkdirSync(dir);
  writeFileSync(join(dir, 'owner'), rec(pid));
};
const read = (/** @type {string} */ f) => (existsSync(f) ? readFileSync(f, 'utf8') : null);

/**
 * A locks folder with a start lock whose owner (900) died, and the processes alive, by the PID in their records.
 * proc(hook) is one process’s checks, with `hook` called on each record it judges, before it’s judged.
 */
function room() {
  const root = mkdtempSync(join(tmpdir(), 'pb-brk-'));
  const lock = join(root, 'start.lock');
  const brk = `${lock}.break`;
  hold(lock, 900);
  const live = new Set();
  const proc = (/** @type {(r: any) => void} */ hook = () => {}) => ({
    bootId: () => BOOT,
    startTime: (/** @type {number} */ pid) => pid,
    sameProcess: (/** @type {any} */ r) => {
      hook(r);
      return live.has(r.pid);
    },
  });
  /** The records in the break lock and in every break lock set aside. */
  const breakers = () =>
    readdirSync(root)
      .filter((n) => n.startsWith('start.lock.break'))
      .map((n) => read(join(root, n, 'owner')));
  return { root, lock, brk, live, proc, breakers, done: () => rmSync(root, { recursive: true, force: true }) };
}

test('the issue’s order: a breaker’s lock set aside by another and not put back stays on disk', () => {
  const r = room();
  try {
    hold(r.brk, 901);
    let step = 0;
    const x = r.proc((o) => {
      // X has judged 901’s break lock stale: Y (902) breaks it and takes a fresh one before X sets it aside.
      if (o.pid === 901 && step === 0) {
        rmSync(r.brk, { recursive: true });
        hold(r.brk, 902);
        r.live.add(902);
      }
      // X has set Y’s lock aside and is judging it there: Z (903) finds the name free and takes it.
      if (o.pid === 902 && step >= 1) {
        rmSync(r.brk, { recursive: true, force: true });
        hold(r.brk, 903);
        r.live.add(903);
      }
      if (o.pid === 901) step++;
    });
    takeLock(r.lock, rec(910), Date.now, x);
    assert.ok(r.breakers().includes(rec(902)), `Y’s live break lock is still on disk (found ${r.breakers().join(', ')})`);
  } finally {
    r.done();
  }
});

test('a breaker and two takers: while X has a live breaker’s lock set aside, an attach that finds the name free neither breaks nor takes the start lock', () => {
  const r = room();
  try {
    hold(r.brk, 901);
    /** @type {boolean | null} */
    let zTook = null;
    const x = r.proc((o) => {
      // X has judged 901’s break lock stale: Y (920) breaks it and takes its own, and is removing the start lock.
      if (o.pid === 901 && !r.live.has(920)) {
        rmSync(r.brk, { recursive: true });
        hold(r.brk, 920);
        r.live.add(920);
      }
      // X has set Y’s lock aside and is judging it there: Z (930), a whole attach, tries the start lock.
      if (o.pid === 920 && zTook === null) {
        r.live.add(930);
        zTook = takeLock(r.lock, rec(930), Date.now, r.proc());
      }
    });
    assert.equal(takeLock(r.lock, rec(910), Date.now, x), false, 'X, which found a live lock, takes nothing');
    assert.equal(zTook, false, 'Z didn’t take the start lock while Y was removing it');
    assert.equal(read(join(r.lock, 'owner')), rec(900), 'the start lock is still the one Y is removing');
    assert.deepEqual(r.breakers(), [rec(920)], 'Y’s break lock is still there, and nobody else’s');
    assert.equal(existsSync(r.brk), false, 'and stays aside: nobody puts it back');
  } finally {
    r.done();
  }
});

test('two breakers and a live holder: both found the same dead lock stale before Y took the name, and neither takes the start lock or removes Y’s break lock', () => {
  const r = room();
  try {
    hold(r.brk, 901);
    /** @type {boolean | null} */
    let wTook = null;
    const w = r.proc((o) => {
      // Both X and W have judged 901 stale: Y (920) breaks it and takes its own before either acts.
      if (o.pid === 901 && !r.live.has(920)) {
        rmSync(r.brk, { recursive: true });
        hold(r.brk, 920);
        r.live.add(920);
      }
    });
    const x = r.proc((o) => {
      if (o.pid === 901 && wTook === null) {
        r.live.add(940);
        wTook = takeLock(r.lock, rec(940), Date.now, w);
      }
    });
    r.live.add(910);
    assert.equal(takeLock(r.lock, rec(910), Date.now, x), false);
    assert.equal(wTook, false);
    assert.equal(read(join(r.lock, 'owner')), rec(900));
    assert.deepEqual(r.breakers(), [rec(920)]);
  } finally {
    r.done();
  }
});

test('the same stale break lock broken twice: the second breaker finds the first one’s fresh start lock and leaves it', () => {
  const r = room();
  try {
    hold(r.brk, 901);
    /** @type {boolean | null} */
    let wTook = null;
    const x = r.proc((o) => {
      // X has judged 901 stale; W (940) breaks it, removes the dead start lock and takes it, start to end.
      if (o.pid === 901 && wTook === null) {
        r.live.add(940);
        wTook = takeLock(r.lock, rec(940), Date.now, r.proc());
      }
    });
    r.live.add(910);
    assert.equal(takeLock(r.lock, rec(910), Date.now, x), false);
    assert.equal(wTook, true);
    assert.equal(read(join(r.lock, 'owner')), rec(940));
    dropLock(r.lock, rec(940));
    assert.deepEqual(readdirSync(r.root), [], 'nothing is left');
  } finally {
    r.done();
  }
});

test('a breaker that died after setting a stale break lock aside leaves nothing the next break keeps', () => {
  const r = room();
  try {
    hold(`${r.brk}.gone.4321`, 950);
    r.live.add(910);
    assert.equal(takeLock(r.lock, rec(910), Date.now, r.proc()), true);
    dropLock(r.lock, rec(910));
    assert.deepEqual(readdirSync(r.root), [], 'the dead lock set aside went with the break');
  } finally {
    r.done();
  }
});

test('a breaker passes its own break lock set aside, left by an earlier try, and drops it with this one', () => {
  const r = room();
  try {
    hold(`${r.brk}.gone.4321`, 910);
    r.live.add(910);
    assert.equal(takeLock(r.lock, rec(910), Date.now, r.proc()), true);
    assert.deepEqual(readdirSync(r.root), ['start.lock'], 'neither break lock is left');
  } finally {
    r.done();
  }
});

test('a dead break lock set aside that can’t be removed: the breaker passes it, takes the start lock and drops its own break lock', {
  skip: process.getuid?.() === 0,
}, () => {
  const r = room();
  const aside = `${r.brk}.gone.4321`;
  try {
    hold(aside, 950);
    chmodSync(aside, 0o500);
    r.live.add(910);
    assert.equal(takeLock(r.lock, rec(910), Date.now, r.proc()), true, 'the dead start lock is broken and taken');
    assert.deepEqual(r.breakers(), [rec(950)], 'no break lock but the dead one is left');
    // 910 dies holding the start lock: the next attach breaks it past the same lock set aside.
    r.live.delete(910);
    r.live.add(911);
    assert.equal(takeLock(r.lock, rec(911), Date.now, r.proc()), true, 'and the next take succeeds');
    assert.deepEqual(r.breakers(), [rec(950)]);
  } finally {
    chmodSync(aside, 0o700);
    r.done();
  }
});

test('a breaker whose own break lock can’t be removed when it lets go leaves nothing that holds the lock', { skip: process.getuid?.() === 0 }, () => {
  const r = room();
  try {
    hold(`${r.brk}.gone.4321`, 920);
    r.live.add(920);
    r.live.add(910);
    // X (910) has taken the name and is judging Y’s (920) live lock set aside: X’s own lock can’t be removed now.
    const x = r.proc((o) => {
      if (o.pid === 920) chmodSync(r.brk, 0o500);
    });
    assert.equal(takeLock(r.lock, rec(910), Date.now, x), false, 'Y still holds the break lock');
    const held = readdirSync(r.root).filter((n) => n.startsWith('start.lock.break.gone.'));
    assert.deepEqual(
      held.map((n) => read(join(r.root, n, 'owner'))),
      [rec(920)],
      'X’s lock isn’t left where a breaker judges it',
    );
    // Y dies: the next attach breaks past it while X still lives.
    r.live.delete(920);
    r.live.add(930);
    assert.equal(takeLock(r.lock, rec(930), Date.now, r.proc()), true);
  } finally {
    for (const n of readdirSync(r.root)) chmodSync(join(r.root, n), 0o700);
    r.done();
  }
});

test('a breaker that died after setting a live breaker’s lock aside: the live one still holds it, and drops it where it is', () => {
  const r = room();
  try {
    /** @type {boolean | null} */
    let zTook = null;
    const paused = () => {
      // Y (920) holds the break lock and is removing the dead start lock. X set Y’s lock aside and died.
      renameSync(r.brk, `${r.brk}.gone.4321`);
      r.live.add(930);
      zTook = takeLock(r.lock, rec(930), Date.now, r.proc());
    };
    r.live.add(920);
    assert.equal(takeLock(r.lock, rec(920), Date.now, { ...r.proc(), paused }), true, 'Y went on and took the start lock');
    assert.equal(zTook, false, 'Z took nothing while Y held the break lock');
    assert.equal(read(join(r.lock, 'owner')), rec(920));
    assert.deepEqual(readdirSync(r.root), ['start.lock'], 'Y dropped its break lock where it was');
  } finally {
    r.done();
  }
});

test('daemon.pid: while a dead serve has left a live serve’s daemon.pid.break aside, another serve neither removes daemon.pid nor takes it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pb-brk-'));
  try {
    const file = join(dir, 'daemon.pid');
    const brk = `${file}.break`;
    const stale = JSON.stringify({ pid: 999_999, bootId: BOOT, startTime: 1 });
    writeFileSync(file, stale);
    // Two serves in this one process, told apart by their start times; both are alive.
    const sameProcess = (/** @type {any} */ o) => o.pid === process.pid && (o.startTime === 55 || o.startTime === 56);
    const y = { bootId: () => BOOT, startTime: () => 55, sameProcess };
    const z = { ...y, startTime: () => 56 };
    /** @type {any} */
    let during = null;
    const paused = () => {
      renameSync(brk, `${brk}.gone.4321`);
      const b = takeDaemonLock(dir, z);
      during = { held: b.held, pid: read(file) };
      if (b.held) b.release();
    };
    const a = takeDaemonLock(dir, { ...y, paused });
    assert.equal(during?.held, false, 'the other serve didn’t take daemon.pid');
    assert.equal(during?.pid, stale, 'nor remove it');
    assert.equal(a.held, true);
    if (a.held) a.release();
    assert.deepEqual(readdirSync(dir), [], 'nothing is left');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
