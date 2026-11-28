// #899: onMachines reports the test’s own failure, not an error from its teardown, and teardown still ends what the
// test started when part of it fails (here, the stand-in’s trace folder gone before teardown reads it).

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { goneVia } from './host.mjs';
import { alive, daemonPid, machine, onMachines, standins, teardown } from './remote-pipeline-machines.mjs';
import { runnerPidIn } from './remote-pipeline-postbox.mjs';

const OWN = 'the test’s own failure';

test('#899 a test that fails, then a teardown that fails, reports the test’s failure with teardown’s error as its cause', async () => {
  await assert.rejects(
    onMachines({}, async (m) => {
      rmSync(m.trace, { recursive: true, force: true });
      throw new Error(OWN);
    }),
    (e) => {
      assert.equal(e.message, OWN);
      assert.equal(e.cause?.code, 'ENOENT', 'teardown’s error rides along as the cause');
      return true;
    },
  );
});

test('#899 a teardown that can’t read the trace still ends the daemon and removes the machine', async () => {
  let pid = 0;
  let root = '';
  // A stand-in daemon, short-lived so that even a regression can’t leave it for long.
  const daemon = spawn('sleep', ['5'], { stdio: 'ignore' });
  try {
    await assert.rejects(
      onMachines({}, async (m) => {
        root = m.root;
        mkdirSync(m.paths.code, { recursive: true });
        pid = daemon.pid ?? 0;
        writeFileSync(`${m.paths.code}/daemon.pid`, JSON.stringify({ pid }));
        rmSync(m.trace, { recursive: true, force: true });
      }),
      { code: 'ENOENT' },
    );
    for (let i = 0; i < 100 && alive(pid); i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(alive(pid), false, 'the daemon is ended though the trace was gone');
    assert.equal(existsSync(root), false, 'the machine’s folder is removed');
  } finally {
    // Assert first, then clean up, so a regression doesn’t leave the stand-in or the folder behind (#899’s own leak).
    // Only a started stand-in: a pid of 0 would SIGKILL this test’s own process group (#2012).
    if (daemon.pid) {
      try {
        process.kill(daemon.pid, 'SIGKILL');
      } catch {}
    }
    if (root) rmSync(root, { recursive: true, force: true });
  }
});

test('#899 a test that passes, then a teardown that fails, reports teardown’s error', async () => {
  // Passes on main: with nothing else failing, teardown’s error is the failure.
  await assert.rejects(
    onMachines({}, async (m) => {
      rmSync(m.trace, { recursive: true, force: true });
    }),
    { code: 'ENOENT' },
  );
});

/**
 * A fake `kill` that records each call and never reaches a real process (#2028). Signal 0 finds no process, as a
 * real one finds none for a PID that isn’t running.
 */
function fakeKill() {
  /** @type {[number, string | number][]} */
  const calls = [];
  const kill = (/** @type {number} */ pid, /** @type {string | number} */ signal) => {
    calls.push([pid, signal]);
    if (signal === 0) throw Object.assign(new Error('no such process'), { code: 'ESRCH' });
  };
  return { calls, kill };
}

// Valid PIDs that no real system hands out (macOS stops below 100,000, Linux at 4,194,304), so even a guard that’s
// broken and a fake that’s bypassed can’t reach a process.
const NEVER = 0x7fffffff;
const NEVER_TOO = 0x7ffffffe;
const BAD = [0, 1, -1, -2, 1.5, Number.NaN, 0x80000000];

/** A machine with its code folder made; `fn` runs with it, and it’s removed however that ends. */
async function withMachine(/** @type {(m: ReturnType<typeof machine>) => any} */ fn) {
  const m = machine({});
  try {
    mkdirSync(m.paths.code, { recursive: true });
    return await fn(m);
  } finally {
    delete process.env.POSTBOX_CLAUDE_RECORD;
    rmSync(m.root, { recursive: true, force: true });
  }
}

const start = `${JSON.stringify({ ev: 'start', at: 1 })}\n`;
const shimLine = (/** @type {unknown} */ pid) => `${JSON.stringify({ ev: 'shim', pid })}\n`;

test('#2028 standins and daemonPid take only child PIDs, and goneVia refuses anything else without signaling it', () =>
  withMachine((m) => {
    for (const name of ['0', '1', '012345', '2147483648', '12345']) writeFileSync(`${m.trace}/${name}.jsonl`, start);
    assert.deepEqual(
      standins(m).map((s) => s.pid),
      [12345],
      'standins ignores 0, 1, leading-zero, and > 32-bit max filenames',
    );
    for (const bad of [...BAD, '123', null, undefined]) {
      writeFileSync(`${m.paths.code}/daemon.pid`, JSON.stringify({ pid: bad }));
      assert.equal(daemonPid(m), null, `daemonPid rejects ${JSON.stringify(bad)}`);
    }
    writeFileSync(`${m.paths.code}/daemon.pid`, JSON.stringify({ pid: 43210 }));
    assert.equal(daemonPid(m), 43210, 'daemonPid returns a valid child PID');
    const { calls, kill } = fakeKill();
    for (const bad of [...BAD, undefined, null]) assert.throws(() => goneVia(/** @type {any} */ (bad), kill), TypeError, `goneVia(${bad}) is refused`);
    assert.deepEqual(calls, [], 'no value that can’t be a PID is signaled, even with signal 0');
    assert.equal(goneVia(NEVER, kill), true, 'a child PID is asked, through the kill given');
    assert.deepEqual(calls, [[NEVER, 0]]);
  }));

test('#2028 teardown won’t run without the kill it signals through', () =>
  withMachine(async (m) => {
    await assert.rejects(teardown(m, [], /** @type {any} */ ({})), /teardown needs the kill/);
  }));

// Before the bad-PID test, so a teardown that stopped using the kill it’s given fails here first, on PIDs nothing holds.
test('#2028 teardown sends its signals through the kill it’s given: SIGTERM to the daemon, SIGKILL to a stray’s group and itself', () =>
  withMachine(async (m) => {
    writeFileSync(`${m.paths.code}/daemon.pid`, JSON.stringify({ pid: NEVER }));
    m.pids.set(NEVER_TOO, 'a stray');
    const { calls, kill } = fakeKill();
    const strays = await teardown(m, [], { kill, isGone: (pid) => pid !== NEVER_TOO, markedPids: () => [], waitMs: 0 });
    assert.deepEqual(strays, [`a stray (${NEVER_TOO})`]);
    assert.deepEqual(calls, [
      [NEVER, 'SIGTERM'],
      [-NEVER_TOO, 'SIGKILL'],
      [NEVER_TOO, 'SIGKILL'],
    ]);
  }));

test('#2028 teardown signals no stand-in, shim, daemon or stray PID that can’t be a child: 0, 1, negative or too big', () =>
  withMachine(async (m) => {
    for (const name of ['0', '1', '2147483648']) writeFileSync(`${m.trace}/${name}.jsonl`, start);
    // A stand-in’s trace gives one shim, its first, so each bad shim has a valid stand-in of its own, with values the
    // stray list below doesn’t hold, so the shims are tested on their own.
    writeFileSync(`${m.trace}/${NEVER_TOO}.jsonl`, `${start}${shimLine(-3)}`);
    writeFileSync(`${m.trace}/${NEVER}.jsonl`, `${start}${shimLine(0x80000001)}`);
    writeFileSync(`${m.paths.code}/daemon.pid`, JSON.stringify({ pid: 1 }));
    for (const bad of BAD) m.pids.set(bad, `bad ${bad}`);
    const { calls, kill } = fakeKill();
    await teardown(m, [], { kill, markedPids: () => [], waitMs: 0 });
    assert.deepEqual(
      new Set(calls.map(String)),
      new Set([String([NEVER, 0]), String([NEVER_TOO, 0])]),
      'the two valid stand-ins are looked at with signal 0, and nothing else is signaled',
    );
  }));

test('#2028 teardown kills a marked process only by a child PID: 0, 1, negative or too big gets nothing', () =>
  withMachine(async (m) => {
    const { calls, kill } = fakeKill();
    const strays = await teardown(m, [], { kill, markedPids: () => [...BAD, NEVER_TOO], waitMs: 0 });
    assert.equal(strays.length, BAD.length + 1, 'every marked process is reported');
    assert.deepEqual(calls, [
      [-NEVER_TOO, 'SIGKILL'],
      [NEVER_TOO, 'SIGKILL'],
    ]);
  }));

test('#2028 a runner.json PID is taken only when it can be a child’s, since the test kills the runner’s group by it', () =>
  withMachine((m) => {
    const turn = 't1';
    const file = m.paths.turn(turn, 'runner.json');
    mkdirSync(file.slice(0, file.lastIndexOf('/')), { recursive: true });
    for (const bad of [...BAD, '123', null]) {
      writeFileSync(file, JSON.stringify({ pid: bad }));
      assert.equal(runnerPidIn(m, turn), null, `runnerPidIn rejects ${JSON.stringify(bad)}`);
    }
    writeFileSync(file, JSON.stringify({ pid: 43210 }));
    assert.equal(runnerPidIn(m, turn), 43210);
  }));
