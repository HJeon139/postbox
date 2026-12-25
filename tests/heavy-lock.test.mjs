import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { acquire } from '../tools/heavy-lock.mjs';

const tool = fileURLToPath(new URL('../tools/heavy-lock.mjs', import.meta.url));
const root = mkdtempSync(join(tmpdir(), 'pb-heavy-'));
after(() => rmSync(root, { recursive: true, force: true }));
let n = 0;
/** A slot folder of its own, the pids in `live` alive and every other gone, and a log. @param {number[]} live */
function machine(live) {
  const dir = join(root, String(n++));
  mkdirSync(dir);
  /** @type {string[]} */
  const log = [];
  return { dir, log, alive: (/** @type {number} */ pid) => live.includes(pid), log1: (/** @type {string} */ m) => log.push(m) };
}

test('two heavy suites get a slot each at once, and a third waits until one of them lets go', async () => {
  const m = machine([1, 2, 3]);
  const o = { dir: m.dir, slots: 2, alive: m.alive, log: m.log1 };
  const first = await acquire({ ...o, pid: 1, label: 'playwright' });
  await acquire({ ...o, pid: 2, label: 'test:process' });
  let polls = 0;
  const third = await acquire({
    ...o,
    pid: 3,
    label: 'test:integration',
    sleep: async () => {
      if (++polls === 3) first();
    },
  });
  assert.equal(polls, 3, 'it waited until the first suite let go');
  assert.deepEqual(m.log, ['Waiting for a heavy-suite slot (2 of 2 in use: pid 1, playwright; pid 2, test:process; 0 waiting ahead of you).']);
  assert.equal(readdirSync(m.dir).length, 2);
  third();
  assert.equal(readdirSync(m.dir).length, 1);
});

test('a slot whose holder has exited is taken over, not waited on', async () => {
  const m = machine([7]);
  const o = { dir: m.dir, slots: 1, alive: m.alive, log: m.log1 };
  writeFileSync(join(m.dir, 'slot-0.json'), JSON.stringify({ pid: 99, label: 'killed run' }), { flag: 'wx' });
  const release = await acquire({ ...o, pid: 7, label: 'playwright', sleep: () => assert.fail('it waited on a dead holder') });
  assert.equal(JSON.parse(readFileSync(join(m.dir, 'slot-0.json'), 'utf8')).pid, 7);
  assert.deepEqual(m.log, []);
  release();
});

test('letting go removes only its own slot, so a run that lost its slot to a takeover can’t free another’s', async () => {
  const m = machine([7, 8]);
  const release = await acquire({ dir: m.dir, slots: 1, alive: m.alive, log: m.log1, pid: 7, label: 'a' });
  writeFileSync(join(m.dir, 'slot-0.json'), JSON.stringify({ pid: 8, label: 'b' }));
  release();
  assert.equal(existsSync(join(m.dir, 'slot-0.json')), true, 'pid 8’s slot is still there');
});

test('a slot file that isn’t JSON counts as free, as a damaged one would', async () => {
  const m = machine([7]);
  writeFileSync(join(m.dir, 'slot-0.json'), '{"pid":', { flag: 'wx' });
  const release = await acquire({ dir: m.dir, slots: 1, alive: m.alive, log: m.log1, pid: 7, label: 'a', sleep: () => assert.fail('it waited') });
  release();
});

test('the slots stay where every run looks for them when POSTBOX_HEAVY_DIR names them, whatever TMPDIR a gate run sets', async (t) => {
  const was = process.env.POSTBOX_HEAVY_DIR;
  t.after(() => (was === undefined ? delete process.env.POSTBOX_HEAVY_DIR : (process.env.POSTBOX_HEAVY_DIR = was)));
  process.env.POSTBOX_HEAVY_DIR = '/shared/postbox-heavy';
  const fresh = await import('../tools/heavy-lock.mjs?heavy-dir');
  assert.equal(fresh.SLOT_DIR, '/shared/postbox-heavy');
});

test('the runs that have waited longest go next, in the order they came, whichever one looks at the slot first', async () => {
  const m = machine([1, 2, 3, 4]);
  const o = { dir: m.dir, slots: 1, alive: m.alive, log: m.log1, sleep: () => new Promise((ok) => setImmediate(ok)) };
  const release = await acquire({ ...o, pid: 1, label: 'holder' });
  /** @type {number[]} */
  const order = [];
  const run = async (/** @type {number} */ pid, /** @type {string} */ at) => {
    const done = await acquire({ ...o, pid, label: `run ${pid}`, now: () => new Date(at) });
    order.push(pid);
    done();
  };
  // The latest waiter starts first, so it looks at the slot first, and the pids run against the order they came in, so
  // the tie-break by pid can’t put them right.
  const runs = [run(2, '2026-12-25T20:00:04Z'), run(3, '2026-12-25T20:00:02Z'), run(4, '2026-12-25T20:00:00Z')];
  await new Promise((ok) => setImmediate(ok));
  release();
  await Promise.all(runs);
  assert.deepEqual(order, [4, 3, 2]);
  assert.ok(
    m.log.some((l) => l.includes('2 waiting ahead of you')),
    'the latest run said two were ahead',
  );
});

test('runs that began in the same millisecond go by pid, the lower first, and neither waits on the other for good', async () => {
  const m = machine([1, 4, 5]);
  let polls = 0;
  const sleep = () => (++polls > 50 ? assert.fail('the two waited on each other') : new Promise((ok) => setImmediate(ok)));
  const o = { dir: m.dir, slots: 1, alive: m.alive, log: m.log1, sleep, now: () => new Date('2026-12-25T20:00:00Z') };
  const release = await acquire({ ...o, pid: 1, label: 'holder' });
  /** @type {number[]} */
  const order = [];
  const run = async (/** @type {number} */ pid) => {
    const done = await acquire({ ...o, pid, label: `run ${pid}` });
    order.push(pid);
    done();
  };
  const runs = [run(5), run(4)];
  await new Promise((ok) => setImmediate(ok));
  release();
  await Promise.all(runs);
  assert.deepEqual(order, [4, 5]);
});

test('a waiter that was killed doesn’t hold up the ones behind it', async () => {
  const m = machine([3]);
  writeFileSync(join(m.dir, '.2.json'), JSON.stringify({ pid: 2, label: 'killed', since: '2026-12-25T20:00:00.000Z' }));
  const release = await acquire({
    dir: m.dir,
    slots: 1,
    alive: m.alive,
    log: m.log1,
    pid: 3,
    label: 'b',
    sleep: () => assert.fail('it waited on a dead waiter'),
  });
  release();
  assert.equal(existsSync(join(m.dir, '.2.json')), false, 'the dead waiter’s file is gone');
});

test('a leftover waiter file whose pid is alive again doesn’t hold up a free slot once its owner stops looking', async () => {
  // A waiter killed while it waited leaves its file, and its pid can come back as an unrelated process, or stay unreaped.
  const m = machine([2, 3]);
  const old = '2026-12-25T19:00:00.000Z';
  writeFileSync(join(m.dir, '.2.json'), JSON.stringify({ pid: 2, label: 'killed', since: old }));
  writeFileSync(join(m.dir, '.4.json'), JSON.stringify({ pid: 2, label: 'killed later', since: old, seen: old }));
  const release = await acquire({
    dir: m.dir,
    slots: 1,
    alive: m.alive,
    log: m.log1,
    pid: 3,
    label: 'b',
    now: () => new Date('2026-12-25T20:00:00Z'),
    sleep: () => assert.fail('it waited on a waiter that stopped looking an hour ago'),
  });
  release();
});

test('a waiter that keeps looking keeps its place, however long it has waited', async () => {
  const m = machine([2, 3]);
  const at = '2026-12-25T20:00:00.000Z';
  writeFileSync(join(m.dir, '.2.json'), JSON.stringify({ pid: 2, label: 'a', since: '2026-12-25T19:00:00.000Z', seen: at }));
  const stop = new Error('it waited');
  const o = { dir: m.dir, slots: 1, alive: m.alive, log: m.log1, pid: 3, label: 'b', now: () => new Date(at) };
  await assert.rejects(acquire({ ...o, sleep: () => Promise.reject(stop) }), stop);
  assert.deepEqual(m.log, ['Waiting for a heavy-suite slot (0 of 1 in use; 1 waiting ahead of you).']);
});

test('a waiter ahead that dies while it waits gives up its place at the next look', async () => {
  const live = [2, 3];
  const m = machine(live);
  const at = new Date().toISOString();
  writeFileSync(join(m.dir, '.2.json'), JSON.stringify({ pid: 2, label: 'a', since: '2026-12-25T19:00:00.000Z', seen: at }));
  let polls = 0;
  const sleep = async () => {
    if (++polls === 1) live.splice(live.indexOf(2), 1); // pid 2 is killed
  };
  const release = await acquire({ dir: m.dir, slots: 1, alive: m.alive, log: m.log1, pid: 3, label: 'b', sleep });
  assert.equal(polls, 1, 'it waited one look, then went');
  release();
});

test('two runs can’t both hold the slot when the run ahead takes it while this one looks', async () => {
  const m = machine([2, 3]);
  const slot = join(m.dir, 'slot-0.json');
  const ahead = join(m.dir, '.2.json');
  writeFileSync(slot, JSON.stringify({ pid: 1, label: 'crashed' }));
  writeFileSync(ahead, JSON.stringify({ pid: 2, label: 'ahead', since: '2026-12-25T19:59:59.000Z', seen: new Date().toISOString() }));
  // Pid 2 takes the slot just as pid 3 finds its crashed holder gone: it puts its file in place and removes its own.
  const alive = (/** @type {number} */ pid) => {
    if (pid === 1 && existsSync(ahead)) {
      rmSync(slot);
      linkSync(ahead, slot);
      rmSync(ahead);
    }
    return m.alive(pid);
  };
  let polls = 0;
  const sleep = async () => {
    assert.equal(JSON.parse(readFileSync(slot, 'utf8')).pid, 2, 'pid 2 still holds the slot');
    if (++polls === 2) rmSync(slot); // pid 2 lets go
  };
  const release = await acquire({ dir: m.dir, slots: 1, alive, log: m.log1, pid: 3, label: 'b', sleep });
  assert.equal(polls, 2, 'it waited until pid 2 let go');
  release();
});

/** Starts a copy of the tool that waits on a private slot folder, and resolves once its waiter file is there. */
async function waitingTool(/** @type {string} */ dir) {
  const env = { ...process.env, POSTBOX_HEAVY_DIR: dir, POSTBOX_HEAVY_SLOTS: '1' };
  delete env.POSTBOX_HEAVY_HELD;
  const child = spawn(process.execPath, [tool, 'test', '--', process.execPath, '-e', ''], { env, stdio: 'ignore' });
  const mine = join(dir, `.${child.pid}.json`);
  for (let i = 0; !existsSync(mine); i++) {
    assert.ok(i < 500, 'the tool started waiting');
    await new Promise((ok) => setTimeout(ok, 10));
  }
  return { child, mine };
}

test('a run stopped while it waits takes its waiter file with it, and still ends by that signal', async () => {
  const m = machine([]);
  writeFileSync(join(m.dir, 'slot-0.json'), JSON.stringify({ pid: process.pid, label: 'this test' }));
  for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT'])) {
    const { child, mine } = await waitingTool(m.dir);
    const ended = once(child, 'exit');
    child.kill(signal);
    assert.deepEqual(await ended, [null, signal]);
    assert.equal(existsSync(mine), false, `its file is gone after ${signal}`);
  }
});

test('one run at a time holds the slot, with real processes racing for it', { timeout: 60_000 }, async (t) => {
  const m = machine([]);
  const log = join(m.dir, 'held.log');
  const script = `
    import { appendFileSync } from 'node:fs';
    import { acquire } from ${JSON.stringify(pathToFileURL(tool).href)};
    const release = await acquire({ label: 'race', dir: ${JSON.stringify(m.dir)}, slots: 1, every: 5, log: () => {} });
    appendFileSync(${JSON.stringify(log)}, 'in ' + process.pid + '\\n');
    await new Promise((ok) => setTimeout(ok, 15));
    appendFileSync(${JSON.stringify(log)}, 'out ' + process.pid + '\\n');
    release();`;
  const runs = Array.from({ length: 8 }, () => spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: 'inherit' }));
  t.after(() => {
    for (const c of runs) c.kill();
  });
  const codes = await Promise.all(runs.map((c) => once(c, 'exit')));
  assert.deepEqual(
    codes.map(([code]) => code),
    Array(8).fill(0),
  );
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines.length, 16);
  for (let i = 0; i < lines.length; i += 2) assert.equal(lines[i + 1], lines[i].replace('in', 'out'), `nobody else came in at line ${i + 2}`);
  assert.deepEqual(readdirSync(m.dir), ['held.log'], 'no slot or waiter file is left');
});
