// The install script and a break lock set aside (#2702; designs/architecture/remote-hosts.md, “Locks on the host”),
// with real sh and tar: a live breaker’s lock set aside still holds <lock>.break, and a dead one’s goes with the next
// break. No network; nothing touches the real home folder.

import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { bootId } from '../../server/remote/host/proc.mjs';
import { bundle } from '../../server/remote/install.mjs';
import { hostPaths } from '../../shared/remote-protocol.mjs';
import { deadPid, installOnce, liveRecord, machines, SKIP, top, V, VERSION } from './remote-install-fixtures.mjs';

test('an install leaves a dead owner’s start lock while a live breaker’s break lock is set aside, and removes a dead one’s set aside', { skip: SKIP }, () => {
  const m = machines();
  try {
    const { tar } = bundle({ version: VERSION });
    const root = join(m.home, '.postbox-remote');
    const lock = hostPaths(m.home, VERSION).lock;
    // Set aside by a breaker that found the name stale a moment before the one in it took it, and died.
    const aside = `${lock}.break.gone.4321`;
    const dead = JSON.stringify({ pid: deadPid(), bootId: bootId(), startTime: 1 });
    const leave = (/** @type {string} */ dir, /** @type {string} */ owner) => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, 'owner'), owner);
    };
    leave(lock, dead);
    leave(aside, liveRecord());
    const r = installOnce(m, tar);
    assert.equal(r.status, 75, `${r.stdout}${r.stderr}`);
    assert.match(r.stderr, new RegExp(`Postbox ${V} is starting on this host; install again in a moment`));
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), dead, 'the start lock the live breaker is removing is left to it');
    assert.equal(readFileSync(join(aside, 'owner'), 'utf8'), liveRecord(), 'and its break lock where it is');
    // Its breaker dies too: the next install breaks both.
    writeFileSync(join(aside, 'owner'), dead);
    const again = installOnce(m, tar);
    assert.equal(again.status, 0, again.stderr);
    assert.equal(again.stdout, `installed ${VERSION}\n`);
    assert.deepEqual(top(root), [VERSION, 'locks'], 'nothing is left in locks');
  } finally {
    rmSync(m.root, { recursive: true, force: true });
  }
});

test('an install passes a dead break lock set aside that can’t be removed, and leaves no break lock of its own', {
  skip: SKIP || process.getuid?.() === 0,
}, () => {
  const m = machines();
  const lock = hostPaths(m.home, VERSION).lock;
  const aside = `${lock}.break.gone.4321`;
  try {
    const { tar } = bundle({ version: VERSION });
    const dead = JSON.stringify({ pid: deadPid(), bootId: bootId(), startTime: 1 });
    for (const dir of [lock, aside]) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(dir, 'owner'), dead);
    }
    chmodSync(aside, 0o500);
    const r = installOnce(m, tar);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, `installed ${VERSION}\n`);
    assert.deepEqual(readdirSync(dirname(lock)), [basename(aside)], 'only the dead one set aside is left in locks');
  } finally {
    chmodSync(aside, 0o700);
    rmSync(m.root, { recursive: true, force: true });
  }
});

/** Puts an `mv` first on the install’s PATH that runs `sh` once, just before it moves `from` to a name with `to` in it. */
function beforeMove(/** @type {ReturnType<typeof machines>} */ m, /** @type {string} */ from, /** @type {string} */ to, /** @type {string} */ sh) {
  const bin = join(m.root, 'bin');
  mkdirSync(bin);
  const once = join(m.root, 'moved');
  const body = `if [ "$1" = "${from}" ] && [ ! -e "${once}" ]; then case $2 in *${to}*) : > "${once}"; ${sh};; esac; fi`;
  writeFileSync(join(bin, 'mv'), `#!/bin/sh\n${body}\nexec /bin/mv "$@"\n`, { mode: 0o755 });
  m.env.PATH = `${bin}:${m.env.PATH}`;
  return once;
}

for (const at of ['breaks a stale one', 'drops its own'])
  test(`an install that sets a live breaker’s break lock aside as it ${at} leaves it there`, { skip: SKIP }, () => {
    const m = machines();
    try {
      const { tar } = bundle({ version: VERSION });
      const lock = hostPaths(m.home, VERSION).lock;
      const brk = `${lock}.break`;
      const dead = JSON.stringify({ pid: deadPid(), bootId: bootId(), startTime: 1 });
      const breaking = at === 'breaks a stale one';
      for (const dir of breaking ? [lock, brk] : [lock]) {
        mkdirSync(dir, { recursive: true, mode: 0o700 });
        writeFileSync(join(dir, 'owner'), dead);
      }
      const live = join(m.root, 'live');
      writeFileSync(live, liveRecord());
      // Another breaker moved what the install judged, and a live one took the name, just before the install’s own mv.
      // The one moved is .gone.0, before any PID’s: held stops at the first live one, so what sorts after it is left.
      const once = beforeMove(m, brk, '.gone.', `/bin/mv "${brk}" "${brk}.gone.0"; mkdir "${brk}"; cp "${live}" "${brk}/owner"`);
      const r = installOnce(m, tar);
      assert.ok(existsSync(once), 'the order was forced');
      assert.equal(r.status, breaking ? 75 : 0, r.stderr);
      const left = readdirSync(dirname(lock)).filter((n) => n.includes('.break'));
      assert.deepEqual(
        left.map((n) => readFileSync(join(dirname(lock), n, 'owner'), 'utf8')),
        [liveRecord()],
        'the live breaker’s record is there, and no other',
      );
      assert.notEqual(left[0], basename(brk), 'set aside, never put back');
    } finally {
      rmSync(m.root, { recursive: true, force: true });
    }
  });
