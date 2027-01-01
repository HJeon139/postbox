// Which process `postbox --finish` signals, with a stand-in process table (#2898, server/finish-command.mjs). With real
// processes: tests/process/finish-command.test.mjs.

import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { finishOther, takesFinish } from '../server/finish-command.mjs';
import { tempDir } from './temp-dirs.mjs';

const PID = 4242;

/** A data folder whose Postbox is PID, started at 100, and a process table that `look` changes at each look. */
function asked(/** @type {(at: { looks: number, started: number | null, alive: boolean }) => void} */ look = () => {}) {
  const dir = tempDir('pb-finish-cmd-');
  writeFileSync(join(dir, 'postbox.lock'), String(PID));
  writeFileSync(join(dir, 'postbox.finish'), JSON.stringify({ pid: PID, started: 100 }));
  const at = { looks: 0, started: /** @type {number | null} */ (100), alive: true };
  const sent = /** @type {string[]} */ ([]);
  const lines = /** @type {string[]} */ ([]);
  const probe = {
    alive: () => {
      at.looks++;
      look(at);
      return at.alive;
    },
    started: async () => at.started,
    kill: (/** @type {number} */ _pid, /** @type {string} */ signal) => {
      sent.push(signal);
      if (signal === 'SIGTERM') at.alive = false;
    },
  };
  return { dir, at, sent, lines, run: (withinMs = 0) => finishOther(dir, { withinMs, lookMs: 1, probe, say: (l) => lines.push(l) }) };
}

test('a Postbox still at work past the limit is stopped', async () => {
  const a = asked();
  assert.equal(await a.run(), 0);
  assert.deepEqual(a.sent, ['SIGUSR2', 'SIGTERM']);
});

test('a process that has the Postbox’s ID after it exited isn’t signaled, and ends the wait', { timeout: 5_000 }, async () => {
  const a = asked((at) => {
    if (at.looks < 2) return;
    at.started = 200;
    rmSync(join(a.dir, 'postbox.lock'), { force: true });
  });
  assert.equal(await a.run(), 0);
  assert.deepEqual(a.sent, ['SIGUSR2']);
  assert.match(a.lines.at(-1) ?? '', /has stopped/);
});

test('a Postbox whose start time reads otherwise after the time zone changes is still waited for', { timeout: 5_000 }, async () => {
  const a = asked((at) => {
    if (at.looks > 1) at.started = 100 + 3_600_000;
    if (at.looks > 20) at.alive = false;
  });
  assert.equal(await a.run(), 0);
  assert.ok(a.at.looks > 20, 'it waits until the process is gone');
  assert.deepEqual(a.sent, ['SIGUSR2']);
});

test('while it can’t tell whose process it is, it waits and doesn’t stop it', { timeout: 5_000 }, async () => {
  const a = asked((at) => {
    at.started = at.looks > 1 ? null : 100;
    if (at.looks > 1) rmSync(join(a.dir, 'postbox.lock'), { force: true });
    if (at.looks > 20) at.alive = false;
  });
  assert.equal(await a.run(), 0);
  assert.ok(a.at.looks > 20, 'it waits until the process is gone');
  assert.deepEqual(a.sent, ['SIGUSR2']);
});

test('a lock that can’t be read isn’t taken for no Postbox running', async () => {
  const a = asked();
  for (const text of ['', 'abc', '0']) {
    writeFileSync(join(a.dir, 'postbox.lock'), text);
    assert.equal(await a.run(), 1, JSON.stringify(text));
    assert.match(a.lines.at(-1) ?? '', /can’t tell/);
  }
  rmSync(join(a.dir, 'postbox.lock'));
  assert.equal(await a.run(), 0);
  assert.match(a.lines.at(-1) ?? '', /No Postbox is running/);
  assert.deepEqual(a.sent, []);
});

test('a link where postbox.finish goes is replaced, and what it leads to is left as it was', async (t) => {
  const dir = tempDir('pb-finish-link-');
  const other = join(tempDir('pb-finish-other-'), 'other.txt');
  writeFileSync(other, 'precious', { mode: 0o644 });
  const path = join(dir, 'postbox.finish');
  symlinkSync(other, path);
  const old = `${path}.1.aa.new`; // left by a start that died
  writeFileSync(old, '');
  utimesSync(old, 1, 1);
  const before = { usr2: process.listeners('SIGUSR2'), exit: process.listeners('exit') };
  t.after(() => {
    for (const l of process.listeners('SIGUSR2')) if (!before.usr2.includes(l)) process.off('SIGUSR2', l);
    for (const l of process.listeners('exit')) if (!before.exit.includes(l)) process.off('exit', l);
  });
  await takesFinish(dir, () => {});
  assert.equal(readFileSync(other, 'utf8'), 'precious');
  assert.equal(existsSync(path) && lstatSync(path).isFile(), true);
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).pid, process.pid);
  assert.deepEqual(readdirSync(dir), ['postbox.finish'], 'no draft is left');
});
