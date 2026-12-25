// Where a new checks wake’s news starts (#2643): from the last read of the same agent’s last checks wake on the pull
// request that could read the news, else from where that wake’s own news started, or else from the call. These pin
// the guards and the edges of that rule.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pollChecks, whatsNew } from '../server/checks-wake.mjs';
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
const call = (f) => {
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  return only(f);
};
const read = (f, sc, got) =>
  pollChecks(
    f.rt,
    sc.id,
    () => {},
    async () => got,
  );

test('a read that couldn’t read the news doesn’t move where the next wake’s news starts', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const sc = call(f);
  t.mock.timers.tick(MIN);
  await read(f, sc, { checks: running, news: [] });
  t.mock.timers.tick(MIN);
  await read(f, sc, { checks: running, news: null, unread: [{ what: 'reviews and labels', why: 'HTTP 502' }] });
  clear(f);
  t.mock.timers.tick(3 * MIN);
  const next = call(f);
  assert.equal(next.checks.since, T0 + MIN, 'from 17:01, the last read that read the news, so a review at 17:01:30 is heard');
  assert.deepEqual(next.checks.seen, { build: 'pending' }, 'what the checks showed at 17:02, the last read of them');
});

test('a wake’s news starts from its last wait’s read once only: a wait canceled before it read starts the next from its call', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const a = call(f);
  t.mock.timers.tick(MIN);
  await read(f, a, { checks: running, news: [] });
  clear(f);
  t.mock.timers.tick(2 * MIN);
  assert.equal(call(f).checks.since, T0 + MIN);
  clear(f);
  t.mock.timers.tick(7 * MIN);
  const c = call(f);
  assert.equal(c.checks.since, T0 + 10 * MIN, 'the 17:01 read was used up by the second call');
  assert.equal(c.checks.first, true);
});

test('a last read later than the call starts the news at the call', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 + 10 * MIN });
  const f = setup();
  t.after(() => clear(f));
  await read(f, call(f), { checks: running, news: [] });
  clear(f);
  t.mock.timers.setTime(T0 + 5 * MIN);
  assert.equal(call(f).checks.since, T0 + 5 * MIN);
});

test('a check that ended in the second the wake was called is news; one that ended the second before isn’t', () => {
  const at = (ms) => [{ name: 'build', bucket: 'pass', completedAt: new Date(ms).toISOString() }];
  assert.match(String(whatsNew('acme/web#12', { since: T0 }, { checks: at(T0), news: [] })), /checks ended: all 1 passed/);
  assert.equal(whatsNew('acme/web#12', { since: T0 }, { checks: at(T0 - 1000), news: [] }), null);
});

test('a read whose wake was canceled while gh ran leaves the next wake’s news where the read before left it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T0 });
  const f = setup();
  t.after(() => clear(f));
  const sc = call(f);
  t.mock.timers.tick(MIN);
  await read(f, sc, { checks: running, news: [] });
  t.mock.timers.tick(MIN);
  // A review at 17:01:30; the agent cancels the wait while the 17:02 read is under way, so it never hears of it.
  const review = [{ kind: 'review', at: '2026-12-24T17:01:30Z', by: 'integrator', state: 'APPROVED' }];
  await pollChecks(
    f.rt,
    sc.id,
    () => {},
    async () => {
      f.rt.cancelSchedule(sc.id);
      return { checks: running, news: review };
    },
  );
  t.mock.timers.tick(MIN);
  const next = call(f);
  assert.equal(next.checks.since, T0 + MIN, 'from 17:01, the last read whose wake was still waiting');
  const fired = [];
  await pollChecks(
    f.rt,
    next.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: running, news: review }),
  );
  assert.deepEqual(fired, [next.id], 'the review reaches the agent');
});
