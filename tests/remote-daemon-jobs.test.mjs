// The host daemon keeping a turn’s background jobs (server/remote/host/daemon-jobs.mjs, #1614): a stop that names them
// ends the CLI at once and leaves them, any later daemon can say which still run, and nothing loses or forgets one.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { tidyJobs } from '../server/remote/host/daemon-jobs.mjs';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { GROUPS, KEEP, quiet, running } from './remote-daemon-jobs-rig.mjs';
import { fakeClock, hello, makeTurn, setup, waitFor } from './remote-daemon-setup.mjs';

test('a stop that keeps jobs kills the CLI at once, with no SIGINT and no signal to a job, and says which run', async () => {
  const { s, c, clock, pid } = await running();
  try {
    assert.equal(c.welcome.keepsJobs, true);
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    const said = await c.msgs.next('jobs');
    assert.deepEqual(said.jobs, [
      { id: 'b1', state: 'running' },
      { id: 'b2', state: 'running' },
    ]);
    assert.deepEqual(s.state.jobLookups, [{ pgid: pid, jobs: KEEP }]);
    assert.ok((await c.msgs.next('ended')).exit, 'the turn ended, rather than being cut off');
    s.alive.delete('t1');
    await clock.tick(60_000);
    assert.deepEqual(s.kills, [[-pid, 'SIGKILL']]);
  } finally {
    await s.done();
  }
});

test('asked later, a job whose groups have all gone has ended, and one with a group left runs; a second stop kills nothing', async () => {
  const { s, c, clock } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    await c.msgs.next('jobs');
    s.state.goneGroups = [7001, 7003];
    c.send('jobs', { turn: 't1' });
    assert.deepEqual(
      (await c.msgs.next('jobs')).jobs.map((j) => j.state),
      ['running', 'ended'],
    );
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await c.msgs.next('jobs');
    assert.equal(s.kills.length, 1);
  } finally {
    await s.done();
  }
});

test('a job’s end is known to a daemon that never saw it run, and after a reboot every job has ended', async () => {
  const s = setup();
  try {
    makeTurn(s.p, 't1', { exit: { code: null, signal: 'SIGKILL', at: 1 } });
    mkdirSync(s.p.jobs, { recursive: true });
    writeFileSync(s.p.turnJobs('t1'), JSON.stringify({ bootId: s.state.boot, jobs: GROUPS }));
    const c = await hello(s);
    const ask = async () => {
      c.send('jobs', { turn: 't1' });
      return (await c.msgs.next('jobs')).jobs.map((/** @type {any} */ j) => j.state);
    };
    assert.deepEqual(await ask(), ['running', 'running']);
    s.state.boot = '11111111-2222-4333-8444-555555555555';
    assert.deepEqual(await ask(), ['ended', 'ended']);
  } finally {
    await s.done();
  }
});

test('when the host’s processes can’t be listed, the turn runs on: a job is never lost to a guess', async () => {
  const { s, c, clock } = await running();
  try {
    s.state.jobGroups = null;
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    const e = await c.msgs.next('error');
    assert.deepEqual([e.re, e.turn], ['stop', 't1']);
    assert.deepEqual(s.kills, []);
    assert.equal(existsSync(s.p.turn('t1', TURN_FILES.exit)), false);
  } finally {
    await s.done();
  }
});

test('a runner that isn’t the turn’s any more is never signaled, and a tool call from the ended turn is refused first', async () => {
  const gone = await running({ same: false });
  try {
    gone.c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    assert.equal((await gone.c.msgs.next('error')).code, 'no-jobs');
    assert.deepEqual(gone.s.kills, []);
  } finally {
    await gone.s.done();
  }
  /** @type {any[]} */
  const order = [];
  const { s, c, clock } = await running({ broker: { stopping: async (/** @type {string} */ turn) => void order.push([turn, s.kills.length]) } });
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    await c.msgs.next('jobs');
    assert.deepEqual(order, [['t1', 0]]);
  } finally {
    await s.done();
  }
});

test('job-stop signals that job’s groups alone, and kills what’s left after the grace period', async () => {
  const { s, c, clock } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    await c.msgs.next('jobs');
    s.kills.length = 0;
    c.send('job-stop', { turn: 't1', job: 'b1' });
    await c.msgs.next('jobs');
    assert.deepEqual(s.kills, [
      [-7001, 'SIGINT'],
      [-7002, 'SIGINT'],
    ]);
    s.state.goneGroups = [7001];
    s.kills.length = 0;
    await clock.tick(5000);
    assert.deepEqual(s.kills, [[-7002, 'SIGKILL']]);
  } finally {
    await s.done();
  }
});

test('a turn that has written more than Postbox had read isn’t cut off, nor one whose job has ended: it runs on, unrecorded', async () => {
  const { s, c, clock, pid } = await running();
  try {
    // Its CLI has gone on since the result: a kill now would end a turn at work.
    const log = '{"type":"result"}\n{"type":"system","subtype":"init"}\n';
    writeFileSync(s.p.turn('t1', TURN_FILES.out), log);
    c.send('stop', { turn: 't1', keep: KEEP, at: 18 });
    c.send('jobs', { turn: 't1' });
    assert.equal((await c.msgs.next('error')).code, 'no-jobs', 'its record went too');
    assert.deepEqual(s.kills, []);
    s.state.jobGroups = [{ id: 'b1', groups: [] }, GROUPS[1]];
    c.send('stop', { turn: 't1', keep: KEEP, at: log.length });
    await quiet(clock);
    c.send('jobs', { turn: 't1' });
    assert.equal((await c.msgs.next('error')).code, 'no-jobs');
    assert.deepEqual(s.kills, []);
    assert.equal(existsSync(s.p.turnJobs('t1')), false);
    s.state.jobGroups = GROUPS;
    c.send('stop', { turn: 't1', keep: KEEP, at: log.length });
    await quiet(clock);
    await c.msgs.next('jobs');
    assert.deepEqual(s.kills, [[-pid, 'SIGKILL']], 'read to its end, with both jobs running, it ends');
  } finally {
    await s.done();
  }
});

test('a plain stop that comes as the turn ended stops the jobs it left, and one for any other ended turn signals nothing', async () => {
  const { s, c, clock } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    await c.msgs.next('jobs');
    s.kills.length = 0;
    c.send('stop', { turn: 't1' });
    await waitFor(() => s.kills.length === 3);
    assert.deepEqual(
      s.kills.map(([, sig]) => sig),
      ['SIGINT', 'SIGINT', 'SIGINT'],
    );
    makeTurn(s.p, 't2', { exit: { code: 0, signal: null, at: 1 } });
    c.send('stop', { turn: 't2' });
    c.send('jobs', { turn: 't2' });
    await c.msgs.next('error');
    assert.equal(s.kills.length, 3);
  } finally {
    await s.done();
  }
});

test('the record of a turn’s jobs is outside its folder, where a daemon from before it deletes what it doesn’t know', async () => {
  const s = setup();
  try {
    makeTurn(s.p, 't1', { exit: { code: null, signal: 'SIGKILL', at: 1 } });
    mkdirSync(s.p.jobs, { recursive: true });
    writeFileSync(s.p.turnJobs('t1'), JSON.stringify({ bootId: s.state.boot, jobs: GROUPS }));
    await s.daemon.cleanup.sweep();
    assert.ok(existsSync(s.p.turnJobs('t1')));
    assert.equal(s.p.turnJobs('t1').startsWith(s.p.turns), false);
  } finally {
    await s.done();
  }
});

test('the daemon’s sweep deletes old records too', async () => {
  const clock = fakeClock(Date.now());
  const s = setup({ clock });
  try {
    mkdirSync(s.p.jobs, { recursive: true });
    writeFileSync(s.p.turnJobs('t1'), JSON.stringify({ bootId: s.state.boot, jobs: GROUPS }));
    utimesSync(s.p.turnJobs('t1'), 1, 1);
    s.state.goneGroups = [7001, 7002, 7003];
    await s.daemon.start();
    await clock.tick(60_000);
    await waitFor(() => !existsSync(s.p.turnJobs('t1')));
  } finally {
    await s.done();
  }
});

test('a record goes once it’s older than logRetention and none of its jobs runs, or might', async () => {
  const s = setup();
  try {
    mkdirSync(s.p.jobs, { recursive: true });
    const path = s.p.turnJobs('t1');
    const groupsLeft = (/** @type {any[]} */ groups) => (s.state.goneGroups ? groups.filter((g) => !s.state.goneGroups?.includes(g.pgid)) : null);
    const d = /** @type {any} */ ({
      p: s.p,
      now: Date.now,
      settings: { logRetention: 60_000 },
      proc: { bootId: () => s.state.boot, groupsLeft },
      log: () => {},
    });
    writeFileSync(path, JSON.stringify({ bootId: s.state.boot, jobs: GROUPS }));
    s.state.goneGroups = [7001, 7002, 7003];
    await tidyJobs(d);
    assert.ok(existsSync(path), 'a new one stays');
    utimesSync(path, 1, 1);
    s.state.goneGroups = [];
    await tidyJobs(d);
    assert.ok(existsSync(path), 'one runs');
    s.state.goneGroups = null;
    await tidyJobs(d);
    assert.ok(existsSync(path), 'the host’s processes can’t be listed');
    s.state.goneGroups = [7001, 7002, 7003];
    await tidyJobs(d);
    assert.equal(existsSync(path), false);
  } finally {
    await s.done();
  }
});

test('removing Postbox from the host stops the jobs it kept there, whose records go with it', async () => {
  const { s, c, clock } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    await c.msgs.next('jobs');
    s.kills.length = 0;
    c.send('remove');
    await c.msgs.next('removed');
    assert.deepEqual(
      s.kills.map(([id]) => id),
      [-7001, -7002, -7003],
    );
  } finally {
    await s.done();
  }
});

test('with one turn’s kept jobs unlisted, removing Postbox signals no turn’s jobs, keeps their records and removes nothing (#1606)', async () => {
  const { s, c, clock } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    await c.msgs.next('jobs');
    // A second turn’s record, whose group alone can’t be listed: t1’s can be, and still none is signaled.
    writeFileSync(s.p.turnJobs('t2'), JSON.stringify({ bootId: s.state.boot, jobs: [{ id: 'b3', groups: [{ pgid: 8001, startTime: 8 }] }] }));
    s.kills.length = 0;
    s.state.unlisted = [8001];
    c.send('remove');
    const err = await c.msgs.next('error');
    assert.equal(err.re, 'remove');
    assert.match(err.message, /can’t be listed.*turn t2 .*nothing was removed/);
    assert.deepEqual(s.kills, [], 'all turns’ groups are signaled or none: no group is signaled on a guess');
    for (const t of ['t1', 't2']) assert.ok(existsSync(s.p.turnJobs(t)), `${t}’s record, which says which processes are the jobs, stays`);
    s.state.unlisted = [];
    c.send('remove');
    await c.msgs.next('removed');
    assert.deepEqual(
      s.kills.map(([id]) => id).sort((a, b) => a - b),
      [-8001, -7003, -7002, -7001],
    );
  } finally {
    await s.done();
  }
});
