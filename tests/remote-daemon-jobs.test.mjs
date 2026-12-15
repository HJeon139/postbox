// The host daemon keeping a turn’s background jobs (server/remote/host/daemon-jobs.mjs, #1614): a stop that names them
// ends the CLI at once and leaves them, any later daemon can say which still run, and nothing loses or forgets one.

import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { fakeClock, hello, makeTurn, setup, startMsg } from './remote-daemon-setup.mjs';

const KEEP = [
  { id: 'b1', command: 'npm test' },
  { id: 'b2', command: 'sleep 9' },
];
const GROUPS = [
  {
    id: 'b1',
    groups: [
      { pgid: 7001, startTime: 5 },
      { pgid: 7002, startTime: 6 },
    ],
  },
  { id: 'b2', groups: [{ pgid: 7003, startTime: 7 }] },
];

/** A daemon with one turn running and the jobs above under it. @param {any} [o] */
async function running(o = {}) {
  const s = setup(o);
  s.state.jobGroups = GROUPS;
  const c = await hello(s);
  c.send('start', startMsg('t1'));
  await c.msgs.next('started');
  return { s, c, pid: JSON.parse(readFileSync(s.p.turn('t1', TURN_FILES.runner), 'utf8')).pid };
}

test('a stop that keeps jobs kills the CLI at once, with no SIGINT and no signal to a job, and says which run', async () => {
  const clock = fakeClock();
  const { s, c, pid } = await running({ clock });
  try {
    assert.equal(c.welcome.keepsJobs, true);
    c.send('stop', { turn: 't1', keep: KEEP });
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
  const { s, c } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP });
    await c.msgs.next('jobs');
    s.state.goneGroups = [7001, 7003];
    c.send('jobs', { turn: 't1' });
    assert.deepEqual(
      (await c.msgs.next('jobs')).jobs.map((j) => j.state),
      ['running', 'ended'],
    );
    c.send('stop', { turn: 't1', keep: KEEP });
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
    writeFileSync(s.p.turn('t1', TURN_FILES.jobs), JSON.stringify({ bootId: s.state.boot, jobs: GROUPS }));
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
  const { s, c } = await running();
  try {
    s.state.jobGroups = null;
    c.send('stop', { turn: 't1', keep: KEEP });
    const e = await c.msgs.next('error');
    assert.deepEqual([e.re, e.turn], ['stop', 't1']);
    assert.deepEqual(s.kills, []);
    assert.equal(existsSync(s.p.turn('t1', TURN_FILES.exit)), false);
  } finally {
    await s.done();
  }
});

test('job-stop signals that job’s groups alone, and kills what’s left after the grace period', async () => {
  const clock = fakeClock();
  const { s, c } = await running({ clock });
  try {
    c.send('stop', { turn: 't1', keep: KEEP });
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

test('a turn’s folder outlives logRetention while a job it kept runs, and goes once none does', async () => {
  const s = setup();
  try {
    makeTurn(s.p, 't1', { exit: { code: null, signal: 'SIGKILL', at: 1 } });
    writeFileSync(s.p.turn('t1', TURN_FILES.jobs), JSON.stringify({ bootId: s.state.boot, jobs: GROUPS }));
    const old = () => {
      // Every file, the ack the sweep itself writes included.
      for (const f of readdirSync(s.p.turn('t1'))) utimesSync(`${s.p.turn('t1')}/${f}`, 1, 1);
      utimesSync(s.p.turn('t1'), 1, 1);
    };
    old();
    await s.daemon.cleanup.sweep();
    assert.ok(existsSync(s.p.turn('t1', TURN_FILES.jobs)), 'the only record of the job stays');
    s.state.goneGroups = [7001, 7002, 7003];
    old();
    await s.daemon.cleanup.sweep();
    assert.equal(existsSync(s.p.turn('t1')), false);
  } finally {
    await s.done();
  }
});

test('removing Postbox from the host stops the jobs it kept there, whose records go with it', async () => {
  const { s, c } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP });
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
