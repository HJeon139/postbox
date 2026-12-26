import assert from 'node:assert/strict';
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { acquire } from '../tools/heavy-lock.mjs';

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

test('a waiter renews its file at every look, so it keeps its place however long it waits', async () => {
  const m = machine([1, 2, 3]);
  let clock = Date.parse('2026-12-25T20:00:00Z');
  const o = { dir: m.dir, slots: 1, alive: m.alive, log: m.log1, now: () => new Date(clock) };
  const release = await acquire({ ...o, pid: 1, label: 'holder' });
  const stop = new Error('it waited');
  let looks = 0;
  const first = acquire({
    ...o,
    pid: 2,
    label: 'a',
    sleep: async () => {
      clock += 1000;
      if (++looks < 15) return;
      // Fifteen seconds in, longer than a file counts without being renewed, a later run comes.
      await assert.rejects(acquire({ ...o, pid: 3, label: 'b', sleep: () => Promise.reject(stop) }), stop);
      release();
    },
  });
  (await first)();
  assert.equal(m.log.at(-1), 'Waiting for a heavy-suite slot (1 of 1 in use: pid 1, holder; 1 waiting ahead of you).');
});
