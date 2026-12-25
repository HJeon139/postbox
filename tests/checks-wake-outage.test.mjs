// A checks wake none of whose reads could read the news (#2706) hands the next wait where its own news started, and
// what it was told there, so a review during the outage, or between a firing and the next call, is told once.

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
const running = [{ name: 'build', bucket: 'pending' }];
const passed = [{ name: 'build', bucket: 'pass', completedAt: '2026-12-24T17:02:10Z' }];
const review = [{ kind: 'review', at: '2026-12-24T17:01:30Z', by: 'integrator', state: 'APPROVED' }];
const noNews = [{ what: 'reviews and labels', why: 'HTTP 502: Bad Gateway' }];
const outage = [{ what: 'checks', why: 'HTTP 502: Bad Gateway' }, ...noNews];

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
/** The agent’s next wait, called a minute after the last one fired, and its first read, where GitHub answers again. */
const nextWait = async (t, f) => {
  clear(f);
  t.mock.timers.tick(MIN);
  const sc = call(f);
  const fired = await read(t, f, sc, { checks: running, news: review });
  return { sc, fired, note: only(f).note ?? '' };
};

test('a review during an outage from the wake’s first read, whose checks then end, is told at the next wait', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const sc = call(f);
  assert.equal(await read(t, f, sc, { checks: running, news: null, unread: noNews }), false);
  assert.equal(await read(t, f, sc, { checks: passed, news: null, unread: noNews }), true, 'the checks ended at 17:02:10');
  const next = await nextWait(t, f);
  assert.equal(next.sc.checks.since, T0, 'from the first wake’s call, where its news started');
  assert.equal(next.fired, true);
  assert.match(next.note, /from GitHub, not from the room: “integrator” reviewed it \(approved\)/);
  clear(f);
  const after = call(f);
  assert.equal(await read(t, f, after, { checks: running, news: review }), false, 'told once: the wait after doesn’t tell it again');
});

test('a review during an outage from the first read is told at the next wait, after three misses fire the wake', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const sc = call(f);
  const fired = [];
  for (let i = 0; i < 3; i++) fired.push(await read(t, f, sc, { checks: running, news: null, unread: noNews }));
  assert.deepEqual(fired, [false, false, true]);
  const next = await nextWait(t, f);
  assert.equal(next.fired, true);
  assert.match(next.note, /“integrator” reviewed it \(approved\)/);
});

test('a total outage on a first wait hands on its since and that it was a first wait', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const sc = call(f);
  assert.equal(sc.checks.first, true);
  for (let i = 0; i < 3; i++) await read(t, f, sc, { checks: null, news: null, unread: outage });
  clear(f);
  t.mock.timers.tick(MIN);
  const next = call(f);
  assert.equal(next.checks.since, T0);
  assert.equal(next.checks.first, true, 'no read of the first wait saw the checks, so failed ones are still news');
  assert.equal(await read(t, f, next, { checks: running, news: review }), true);
  assert.match(only(f).note, /“integrator” reviewed it \(approved\)/);
});

test('a review between a firing and the next call is told by the wait after, when that next wait couldn’t read the news', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const first = call(f);
  assert.equal(await read(t, f, first, { checks: passed, news: [] }), true, 'fired at 17:01 with its checks ended');
  clear(f);
  t.mock.timers.tick(MIN);
  // The review lands at 17:01:30; the second wait is called at 17:02, and none of its reads can read the news.
  const second = call(f);
  assert.equal(second.checks.since, T0 + MIN);
  for (let i = 0; i < 3; i++) await read(t, f, second, { checks: running, news: null, unread: noNews });
  const third = await nextWait(t, f);
  assert.equal(third.sc.checks.since, T0 + MIN, 'from the first wait’s read, which the second handed on');
  assert.equal(third.fired, true);
  assert.match(third.note, /“integrator” reviewed it \(approved\)/);
});

test('one good read, then an outage, a review and checks that end: the next wait tells the review once', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const sc = call(f);
  assert.equal(await read(t, f, sc, { checks: running, news: [] }), false, 'the 17:01 read could read the news');
  assert.equal(await read(t, f, sc, { checks: passed, news: null, unread: noNews }), true);
  const next = await nextWait(t, f);
  assert.equal(next.sc.checks.since, T0 + MIN);
  assert.equal(next.fired, true);
  assert.match(next.note, /“integrator” reviewed it \(approved\)/);
});

test('checks that ended during the outage are told again at the next wait’s first read, and not at the one after', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const ended = [{ name: 'build', bucket: 'pass', completedAt: '2026-12-24T17:00:30Z' }];
  assert.equal(await read(t, f, call(f), { checks: ended, news: null, unread: noNews }), true);
  clear(f);
  const next = call(f);
  assert.equal(await read(t, f, next, { checks: ended, news: [] }), true, 'its news starts where the first wake’s did');
  assert.equal(only(f).note, 'acme/web#12’s checks ended: all 1 passed or were skipped.');
  clear(f);
  assert.equal(await read(t, f, call(f), { checks: ended, news: [] }), false);
});

/** A commit status: gh gives it no end time, so the last read of it is what tells a change. */
const jenkins = (bucket) => [{ name: 'ci/jenkins', bucket }];
/**
 * Wait 1, a first wait, fires at its first read, of ci/jenkins passing; wait 2’s reads, each answering as got, fire after three misses; wait 3’s first read
 * sees ci/jenkins as bucket. Whether wait 3 fired, and its note.
 */
const statusAfterOutage = async (t, got, bucket) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  assert.equal(await read(t, f, call(f), { checks: jenkins('pass'), news: [] }), true);
  clear(f);
  const second = call(f);
  assert.deepEqual(second.checks.seen, { 'ci/jenkins': 'pass' });
  const fired = [];
  for (let i = 0; i < 3; i++) fired.push(await read(t, f, second, got));
  assert.deepEqual(fired, [false, false, true]);
  clear(f);
  t.mock.timers.tick(MIN);
  const third = call(f);
  return { fired: await read(t, f, third, { checks: jenkins(bucket), news: [] }), note: only(f).note ?? '' };
};

for (const [what, got] of [
  ['a total outage', { checks: null, news: null, unread: outage }],
  ['an outage of the checks alone', { checks: null, news: [], unread: [outage[0]] }],
]) {
  test(`a status that failed during ${what} on a later wait wakes the wait after at its first read`, async (t) => {
    const third = await statusAfterOutage(t, got, 'fail');
    assert.equal(third.fired, true, 'the outage hands on the last read’s ci/jenkins: pass, so fail is news');
    assert.match(third.note, /checks ended: 1 of 1 failed or were canceled, named on GitHub “ci\/jenkins”/);
  });

  test(`a status that stayed passing through ${what} on a later wait doesn’t wake the wait after`, async (t) => {
    assert.equal((await statusAfterOutage(t, got, 'pass')).fired, false);
  });
}

test('a status that failed during a total outage, after a first wait that read only the news, wakes the wait after', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const first = call(f);
  const fired = [];
  for (let i = 0; i < 3; i++) fired.push(await read(t, f, first, { checks: null, news: [], unread: [outage[0]] }));
  assert.deepEqual(fired, [false, false, true], 'the first wait read the news, never the checks');
  clear(f);
  const second = call(f);
  assert.equal(second.checks.first, true, 'no wait has read the checks, so it has no baseline to hand on');
  for (let i = 0; i < 3; i++) await read(t, f, second, { checks: null, news: null, unread: outage });
  clear(f);
  t.mock.timers.tick(MIN);
  const third = call(f);
  assert.equal(await read(t, f, third, { checks: jenkins('fail'), news: [] }), true);
  assert.match(only(f).note ?? '', /checks ended: 1 of 1 failed or were canceled, named on GitHub “ci\/jenkins”/);
});

test('after a first wait in a total outage, the answer says checks wake the next wait from where that wait left off', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  for (let i = 0; i < 3; i++) await read(t, f, call(f), { checks: null, news: null, unread: outage });
  clear(f);
  t.mock.timers.tick(MIN);
  const { message } = scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  assert.doesNotMatch(message, /passed before now/);
  assert.match(
    message,
    /Checks that had all passed before 2026-12-24T17:00:00\.000Z, where your last wait on it, which couldn’t read them, left off, don’t wake you/,
  );
  assert.equal(await read(t, f, only(f), { checks: passed, news: [] }), true, 'checks that passed at 17:02:10, during the outage, wake it');
});

test('a review told in the second a wait starts from isn’t told again after the next wait’s news outage', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const inSecond = [{ kind: 'review', at: '2026-12-24T17:01:00Z', by: 'integrator', state: 'APPROVED' }];
  assert.equal(await read(t, f, call(f), { checks: running, news: inSecond }), true, 'told at the 17:01:00 read');
  clear(f);
  const second = call(f);
  assert.equal(second.checks.since, T0 + MIN);
  for (let i = 0; i < 3; i++) await read(t, f, second, { checks: running, news: null, unread: noNews });
  clear(f);
  const third = call(f);
  assert.equal(third.checks.since, T0 + MIN, 'from the second wait’s own since');
  assert.deepEqual(third.checks.told, second.checks.told, 'with what it was told there');
  assert.equal(await read(t, f, third, { checks: running, news: inSecond }), false);
});
