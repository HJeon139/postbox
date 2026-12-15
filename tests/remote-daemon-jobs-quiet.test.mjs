// The quiet second before the host daemon ends a turn and keeps its jobs (server/remote/host/daemon-jobs.mjs,
// KEEP_QUIET_MS, #1614): Claude Code writes its own session file a little behind its output, and a SIGKILL skips what it
// hasn’t written. What may come within that second: another turn’s messages, more output, a Stop, a dropped link.

import assert from 'node:assert/strict';
import { existsSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { KEEP_QUIET_MS } from '../server/remote/host/daemon-constants.mjs';
import { TURN_FILES } from '../shared/remote-protocol.mjs';
import { KEEP, quiet, running } from './remote-daemon-jobs-rig.mjs';
import { hello, startMsg, waitFor } from './remote-daemon-setup.mjs';

test('the CLI is killed only after a quiet second, so its own record of the reply is written, and no other message waits for it', async () => {
  const { s, c, clock, pid } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await waitFor(() => clock.queue.some((t) => t.at === KEEP_QUIET_MS));
    await clock.tick(KEEP_QUIET_MS - 1);
    assert.deepEqual(s.kills, []);
    c.send('start', startMsg('t2'));
    assert.equal((await c.msgs.next('started')).turn, 't2', 'another agent’s turn starts meanwhile');
    await clock.tick(1);
    await c.msgs.next('jobs');
    assert.deepEqual(s.kills, [[-pid, 'SIGKILL']]);
  } finally {
    await s.done();
  }
});

test('a turn that writes within the quiet second runs on, and a later request starts the second again', async () => {
  const { s, c, clock } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await waitFor(() => clock.queue.some((t) => t.at === KEEP_QUIET_MS));
    await clock.tick(KEEP_QUIET_MS - 1);
    writeFileSync(s.p.turn('t1', TURN_FILES.out), '{"type":"system"}\n');
    c.send('stop', { turn: 't1', keep: KEEP, at: 18 });
    await waitFor(() => clock.queue.some((t) => t.at === 2 * KEEP_QUIET_MS - 1));
    await clock.tick(1);
    assert.deepEqual(s.kills, [], 'the first request’s second is over, and it was replaced');
    await clock.tick(KEEP_QUIET_MS - 1);
    await c.msgs.next('jobs');
    assert.equal(s.kills.length, 1);
  } finally {
    await s.done();
  }
});

test('Stop within the quiet second, or while the turn is being ended, stops it with its jobs: none is kept', async () => {
  const first = await running();
  try {
    first.c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await waitFor(() => first.clock.queue.some((t) => t.at === KEEP_QUIET_MS));
    first.c.send('stop', { turn: 't1' });
    await waitFor(() => first.s.kills.length === 1);
    await first.clock.tick(KEEP_QUIET_MS);
    assert.deepEqual(first.s.kills, [[-first.pid, 'SIGINT']]);
    assert.equal(existsSync(first.s.p.turnJobs('t1')), false);
  } finally {
    await first.s.done();
  }
  /** @type {any} */
  let r = null;
  let stops = 0;
  // The broker hears of each stop first: as it hears of the keep’s, the person’s Stop comes and goes right through.
  const stopping = async () => {
    if (stops++) return;
    r.c.send('stop', { turn: 't1' });
    await waitFor(() => r.s.kills.length > 0);
  };
  r = await running({ broker: { stopping } });
  try {
    r.c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(r.clock);
    assert.deepEqual(r.s.kills[0], [-r.pid, 'SIGINT']);
    assert.ok(!r.s.kills.some(([, sig]) => sig === 'SIGKILL'), 'the CLI gets Stop’s grace, not the keep’s kill');
    assert.equal(existsSync(r.s.p.turnJobs('t1')), false);
  } finally {
    await r.s.done();
  }
});

test('a request whose connection went within the quiet second ends nothing: Postbox asks again when it’s back', async () => {
  const { s, c, clock } = await running();
  try {
    c.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await waitFor(() => clock.queue.some((t) => t.at === KEEP_QUIET_MS));
    c.input.end();
    await new Promise((r) => setTimeout(r, 20));
    await clock.tick(KEEP_QUIET_MS);
    assert.deepEqual(s.kills, []);
    const again = await hello(s);
    again.send('stop', { turn: 't1', keep: KEEP, at: 0 });
    await quiet(clock);
    await again.msgs.next('jobs');
    assert.equal(s.kills.length, 1);
  } finally {
    await s.done();
  }
});
