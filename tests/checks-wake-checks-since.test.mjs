// A checks wake keeps where its checks start apart from where its news starts (#2714): a wait that reads the news but
// not the checks moves only the news on, so a check that failed during that outage still wakes the wait after.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pollChecks } from '../server/checks-wake.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { setup } from './side-threads-fixture.mjs';

const clear = (f) => {
  for (const sc of Object.values(f.store.state.schedules)) f.rt.cancelSchedule(sc.id);
};
const only = (f) => Object.values(f.store.state.schedules)[0];
const gh = () => true;
const T0 = Date.parse('2026-12-24T17:00:00Z');
const MIN = 60_000;
const passed = [{ name: 'build', bucket: 'pass', completedAt: '2026-12-24T17:00:30Z' }];
const failedAt = [{ name: 'build', bucket: 'fail', completedAt: '2026-12-24T17:02:30Z' }];
const noChecks = [{ what: 'checks', why: 'HTTP 502: Bad Gateway' }];

const call = (f) => {
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  return only(f);
};
/** One read of the wake, a minute after the last, with what gh answered; whether it fired. */
const read = async (t, f, sc, got) => {
  t.mock.timers.tick(MIN);
  const fired = [];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => got,
  );
  return fired.length > 0;
};

/**
 * Wait 1 fires at its 17:01 read, of checks that passed; wait 2, called then, reads the news but not the checks at
 * 17:02, 17:03 and 17:04, and fires at the third miss, while the build runs again and fails at 17:02:30. Wait 3 is
 * called at 17:05.
 */
const afterChecksOutage = async (t, f) => {
  assert.equal(await read(t, f, call(f), { checks: passed, news: [] }), true);
  clear(f);
  const second = call(f);
  const fired = [];
  for (let i = 0; i < 3; i++) fired.push(await read(t, f, second, { checks: null, news: [], unread: noChecks }));
  assert.deepEqual(fired, [false, false, true]);
  clear(f);
  t.mock.timers.tick(MIN);
  return call(f);
};

test('a check that failed while a later wait read only the news wakes the next wait at its first good read', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const third = await afterChecksOutage(t, f);
  assert.equal(await read(t, f, third, { checks: failedAt, news: [] }), true, 'the build failed at 17:02:30, during the outage');
  assert.match(only(f).note, /acme\/web#12’s checks ended: 1 of 1 failed or were canceled, named on GitHub “build”/);
  assert.equal(third.checks.since, T0 + 4 * MIN, 'its news starts at wait 2’s last read of the news');
  assert.equal(third.checks.checksSince, T0 + MIN, 'its checks start at wait 1’s read, the last that read them');
});

test('where a wake’s checks start is kept on its schedule, so a restart keeps it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const third = await afterChecksOutage(t, f);
  f.rt.rearmSchedules();
  assert.equal(only(f).checks.checksSince, T0 + MIN);
  assert.equal(await read(t, f, third, { checks: failedAt, news: [] }), true);
});

test('a wait whose reads all read both starts its checks where its news starts, as before', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const first = call(f);
  assert.equal(first.checks.checksSince, undefined, 'a first wait’s checks start at its call');
  assert.equal(await read(t, f, first, { checks: passed, news: [] }), true);
  clear(f);
  const next = call(f);
  assert.deepEqual(next.checks, { repo: 'acme/web', number: 12, since: T0 + MIN, seen: {} }, 'one start, as before #2714');
});

test('an outage longer than one wait: a second wait that reads only the news hands the same checks start on', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const third = await afterChecksOutage(t, f);
  for (let i = 0; i < 3; i++) await read(t, f, third, { checks: null, news: [], unread: noChecks });
  clear(f);
  const fourth = call(f);
  assert.equal(fourth.checks.checksSince, T0 + MIN, 'still wait 1’s read, the last that read the checks');
  assert.equal(await read(t, f, fourth, { checks: failedAt, news: [] }), true);
});

test('a wait that read the checks once, then only the news, starts the next wait’s checks at that one read', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  assert.equal(await read(t, f, call(f), { checks: passed, news: [] }), true);
  clear(f);
  const second = call(f);
  assert.equal(await read(t, f, second, { checks: [{ name: 'build', bucket: 'pending' }], news: [] }), false);
  for (let i = 0; i < 3; i++) await read(t, f, second, { checks: null, news: [], unread: noChecks });
  clear(f);
  assert.equal(call(f).checks.checksSince, T0 + 2 * MIN, 'the 17:02 read, the last that read the checks');
});

test('after a first wait that read only the news, the answer gives where that wait’s checks started', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const first = call(f);
  for (let i = 0; i < 3; i++) await read(t, f, first, { checks: null, news: [], unread: noChecks });
  clear(f);
  const r = scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  assert.match(r.message, /Checks that had all passed before 2026-12-24T17:00:00\.000Z, where your last wait on it, which couldn’t read them, left off,/);
  assert.deepEqual(only(f).checks, { repo: 'acme/web', number: 12, since: T0 + 3 * MIN, checksSince: T0, first: true });
});
