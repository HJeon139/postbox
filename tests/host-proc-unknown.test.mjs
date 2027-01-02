// A host whose /proc hides its facts from a live process, such as one with an empty filesystem mounted over it: its
// runner still takes signal 0, but its boot ID and start time can’t be read, so whether it’s still the runner can’t be
// told. sameProcess says so (null), and no caller ends, cleans up after, breaks the lock of, or signals a process it
// can’t confirm (#1606).

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCleanup } from '../server/remote/host/cleanup.mjs';
import { EXIT, takeDaemonLock, takeLock } from '../server/remote/host/daemon.mjs';
import { sameProcess } from '../server/remote/host/proc.mjs';
import { hostPaths, TURN_FILES } from '../shared/remote-protocol.mjs';
import { setup as cleanupSetup, DAY, makeTurn } from './remote-cleanup-setup.mjs';
import { KEEP, quiet, running } from './remote-daemon-jobs-rig.mjs';
import { CEILING_MS, KILL_WAIT_MS, startOnHost } from './remote-daemon-running-setup.mjs';
import { BOOT, waitFor } from './remote-daemon-setup.mjs';

const BOOT_FILE = '/proc/sys/kernel/random/boot_id';
const ID = 'c289b1d7-f351-40ee-a182-de97532ef9d9';
const REC = { pid: 4321, bootId: ID, startTime: 98765 };
const STAT = `4321 (node) S 1 4321 4321 ${Array(15).fill(0).join(' ')} 98765\n`;
/** proc.mjs’s options over these /proc files, with PID 4321 alive. @param {Record<string, string>} files */
const over = (files) => ({
  platform: 'linux',
  kill: () => true,
  readFile: (/** @type {string} */ p) => {
    if (!Object.hasOwn(files, p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return files[p];
  },
});

test('#1606 sameProcess can’t tell, rather than says no, when the boot ID or the start time can’t be read', () => {
  assert.equal(sameProcess(REC, over({ [BOOT_FILE]: `${ID}\n`, '/proc/4321/stat': STAT })), true, 'both read: as before');
  assert.equal(sameProcess(REC, over({ '/proc/4321/stat': STAT })), null, 'no boot ID');
  assert.equal(sameProcess(REC, over({ [BOOT_FILE]: `${ID}\n` })), null, 'no start time');
  assert.equal(sameProcess(REC, over({})), null, '/proc hidden');
  assert.equal(sameProcess({ ...REC, startTime: 1 }, over({ [BOOT_FILE]: `${ID}\n`, '/proc/4321/stat': STAT })), false, 'another start: as before');
  const gone = () => {
    throw Object.assign(new Error('ESRCH'), { code: 'ESRCH' });
  };
  assert.equal(sameProcess(REC, { ...over({}), kill: gone }), false, 'a PID that’s gone is gone, /proc or not');
});

test('#1606 a removal while /proc is hidden keeps everything: a live runner it can’t tell has gone isn’t read as gone', async () => {
  const { s, c, host } = await startOnHost({ stopGraceMs: 0, removeWaitMs: 50 });
  try {
    host.hidden = true;
    c.send('remove');
    const e = await c.msgs.next('error');
    assert.equal(e.re, 'remove');
    assert.match(e.message, /can’t tell whether turn t1 still runs/);
    assert.ok(existsSync(s.p.root), 'nothing was removed');
    assert.ok(!c.msgs.messages.some((m) => m.type === 'removed'));
    assert.deepEqual(s.kills, [], 'nothing it can’t confirm is its runner was signaled');
  } finally {
    await s.done();
  }
});

test('#1606 the scan doesn’t mark a silent runner interrupted while /proc is hidden', async () => {
  const { s, c, host } = await startOnHost();
  try {
    s.alive.delete('t1');
    host.hidden = true;
    assert.equal((await s.daemon.scan()).find((t) => t.turn === 't1')?.state, 'running');
    await s.looks(3, c);
    assert.deepEqual(s.ended(c), [], 'the follower doesn’t end it either');
  } finally {
    await s.done();
  }
});

test('#1606 a silent runner that can’t be told ends at the ceiling as interrupted and unkilled, with nothing signaled', async () => {
  const { s, c, host } = await startOnHost();
  try {
    s.alive.delete('t1');
    host.hidden = true;
    await s.looks(2, c);
    await s.clock.tick(CEILING_MS);
    await s.looks(1, c);
    assert.deepEqual(s.ended(c), [], 'it waits out the kill’s wait too');
    await s.clock.tick(KILL_WAIT_MS);
    const ended = await c.msgs.next('ended');
    assert.equal(ended.exit, null);
    assert.equal(ended.unkilled, true, 'the laptop hears it may still run');
    assert.deepEqual(s.kills, []);
    assert.ok(s.logs.some((l) => /Can’t tell whether process 4001 is still turn t1’s runner, so nothing was signaled/.test(l)));
  } finally {
    await s.done();
  }
});

test('#1606 Stop while /proc is hidden signals nothing and doesn’t end a turn it can’t tell has gone', async () => {
  const { s, c, host } = await startOnHost();
  try {
    host.hidden = true;
    c.send('stop', { turn: 't1' });
    await s.looks(3, c);
    assert.deepEqual(s.kills, []);
    assert.deepEqual(s.ended(c), []);
    assert.equal((await s.daemon.scan())[0].state, 'running');
    assert.ok(s.logs.some((l) => /Stop for turn t1: can’t tell whether process 4001 is still its runner/.test(l)));
  } finally {
    await s.done();
  }
});

test('#1606 Stop’s SIGKILL after its grace period isn’t sent to a runner that can’t be told by then', async () => {
  const { s, c, host } = await startOnHost();
  try {
    c.send('stop', { turn: 't1' });
    await waitFor(() => s.kills.length > 0);
    assert.deepEqual(s.kills, [[-4001, 'SIGINT']], 'its SIGINT, while /proc could be read');
    host.hidden = true;
    await s.clock.tick(5000);
    await s.looks(1, c);
    assert.deepEqual(s.kills, [[-4001, 'SIGINT']], 'no SIGKILL');
    assert.equal(existsSync(s.p.turn('t1', TURN_FILES.exit)), false, 'no end recorded for it');
  } finally {
    await s.done();
  }
});

test('#1606 a daemon.pid whose daemon can’t be told stays: the new serve exits rather than break it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pbl-'));
  try {
    const file = join(dir, 'daemon.pid');
    const theirs = JSON.stringify({ pid: 4242, bootId: BOOT, startTime: 5 });
    writeFileSync(file, theirs);
    const lock = takeDaemonLock(dir, { bootId: () => BOOT, startTime: () => 55, sameProcess: () => null });
    assert.equal(lock.held, false);
    assert.equal(lock.held === false && lock.code, EXIT.unavailable);
    assert.match(lock.held === false ? lock.why : '', /Couldn’t tell whether daemon 4242, which holds .*daemon\.pid, still runs/);
    assert.equal(readFileSync(file, 'utf8'), theirs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('#1606 a start lock whose owner can’t be told isn’t broken, however old: it’s waited for', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pbl-'));
  try {
    const lock = join(dir, 'lock');
    mkdirSync(lock);
    const theirs = JSON.stringify({ pid: 4242, bootId: BOOT, startTime: 5 });
    writeFileSync(join(lock, 'owner'), theirs);
    utimesSync(lock, 1, 1);
    const proc = { bootId: () => BOOT, startTime: () => 55, sameProcess: () => null };
    assert.equal(
      takeLock(lock, JSON.stringify({ pid: process.pid }), () => Date.now() + 365 * DAY, proc),
      false,
    );
    assert.equal(readFileSync(join(lock, 'owner'), 'utf8'), theirs);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('#1606 cleanup keeps what a process it can’t tell may use, caps no turn it can’t tell, and signals no daemon it can’t tell', async () => {
  const s = cleanupSetup({ logMaxBytes: 8 });
  try {
    const untold = createCleanup({
      home: s.home,
      version: '0.10.0',
      paths: s.p,
      now: () => Date.now() + 30 * DAY,
      settings: () => ({ logRetention: DAY, logMaxBytes: 8 }),
      sameProcess: () => null,
      stopTurn: async (/** @type {string} */ turn) => s.stops.push(turn),
      onCap: (/** @type {string} */ turn, /** @type {string} */ text) => s.caps.push({ turn, text }),
    });
    makeTurn(s.p, 't1', { exit: false, version: '0.8.0' });
    for (const v of ['0.6.0', '0.7.0', '0.8.0']) mkdirSync(join(s.p.root, v, 'server'), { recursive: true });
    mkdirSync(hostPaths(s.home, '0.6.0').lock, { recursive: true });
    writeFileSync(join(hostPaths(s.home, '0.6.0').lock, 'owner'), JSON.stringify({ pid: 911, bootId: BOOT, startTime: 1 }));
    writeFileSync(join(s.p.root, '0.7.0', 'daemon.pid'), JSON.stringify({ pid: 901, bootId: BOOT, startTime: 1 }));
    const swept = await untold.sweep();
    assert.deepEqual(swept.folders, [], 'its turn folder stays past logRetention');
    assert.deepEqual([swept.capped, s.stops, s.caps], [[], [], []], 'its logs over the cap stop nothing');
    assert.deepEqual(swept.retired, []);
    assert.deepEqual(swept.skipped.sort(), ['0.6.0', '0.7.0', '0.8.0'], 'a lock’s owner, a daemon and a turn it can’t tell each keep their version');
    const signaled = [];
    await untold.removeAll((/** @type {number} */ pid) => signaled.push(pid));
    assert.deepEqual(signaled, [], 'a PID it can’t tell may be another process’s now');
  } finally {
    s.done();
  }
});

test('#1606 a stop that keeps jobs while the runner can’t be told runs the turn on, and doesn’t kill its CLI', async () => {
  let told = true;
  const { s, c, clock } = await running({ sameProcess: async () => (told ? true : null) });
  try {
    told = false;
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    const e = await c.msgs.next('error');
    assert.deepEqual([e.code, e.re, e.turn], ['internal', 'stop', 't1']);
    assert.match(e.message, /can’t tell whether process \d+ is still this turn’s runner/);
    assert.deepEqual(s.kills, [], 'its CLI isn’t killed');
    assert.equal(existsSync(s.p.turnJobs('t1')), false);
    assert.ok(!c.msgs.messages.some((m) => m.type === 'ended'), 'nor is it ended');
  } finally {
    await s.done();
  }
});
