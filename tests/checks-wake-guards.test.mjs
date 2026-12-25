// The guards in what a checks wake makes of a commit status, and of a read, as a baseline (#2643): each test here
// fails with one of them taken out.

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
const since = Date.parse('2026-12-24T17:00:00Z');
/** A commit status: gh gives it no end time. */
const status = (bucket) => ({ name: 'ci/jenkins', bucket, completedAt: '0001-01-01T00:00:00Z' });
const call = (f) => {
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  return only(f);
};
/** One read of the wake, giving what gh found; returns the ids it fired. */
async function read(f, sc, got) {
  const fired = [];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => got,
  );
  return fired;
}

test('on a later wait with no baseline, a commit status at the first read isn’t news', () => {
  assert.equal(whatsNew('acme/web#12', { since }, { checks: [status('pass')], news: [] }), null);
});

test('on a first wait with no baseline, a commit status that passed is news at the first read: it may have just ended', () => {
  assert.equal(
    whatsNew('acme/web#12', { since, first: true }, { checks: [status('pass')], news: [] }),
    'acme/web#12’s checks ended: all 1 passed or were skipped.',
  );
});

test('a later wait with no baseline keeps its first read’s, so a status that then fails wakes it', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  // A later wait with no baseline, as a wake an older Postbox stored can be: a wait now gets one from an earlier wait’s
  // read of the checks, or is a first wait.
  f.rt.schedule(f.alpha.id, { inMs: 3_600_000, checks: { repo: 'acme/web', number: 12, since } });
  const sc = only(f);
  assert.equal(sc.checks.first, undefined);
  assert.equal(sc.checks.seen, undefined);
  assert.deepEqual(await read(f, sc, { checks: [status('pending')], news: [] }), []);
  assert.deepEqual(only(f).checks.seen, { 'ci/jenkins': 'pending' }, 'the first read’s baseline is stored');
  assert.deepEqual(await read(f, sc, { checks: [status('fail')], news: [] }), [sc.id]);
});

test('the baseline is the first read’s: a status that runs again and ends as it was isn’t news', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const first = call(f);
  await read(f, first, { checks: [status('pass')], news: [] });
  clear(f);
  const sc = call(f);
  assert.deepEqual(sc.checks.seen, { 'ci/jenkins': 'pass' });
  assert.deepEqual(await read(f, sc, { checks: [status('pending')], news: [] }), []);
  assert.deepEqual(only(f).checks.seen, { 'ci/jenkins': 'pass' }, 'a later read doesn’t replace it');
  assert.deepEqual(await read(f, sc, { checks: [status('pass')], news: [] }), [], 'it waits on, for a review');
});

test('a first wait’s read that could read nothing leaves the next wait a first wait', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const unread = [
    { what: 'checks', why: 'HTTP 502' },
    { what: 'reviews and labels', why: 'HTTP 502' },
  ];
  assert.deepEqual(await read(f, call(f), { checks: null, news: null, unread }), []);
  clear(f);
  assert.equal(call(f).checks.first, true);
});

test('a read that found nothing, whose wake was canceled while gh ran, leaves the next wait a first wait', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const sc = call(f);
  await pollChecks(
    f.rt,
    sc.id,
    () => {},
    async () => {
      f.rt.cancelSchedule(sc.id);
      return { checks: [{ name: 'build', bucket: 'pending' }], news: [] };
    },
  );
  assert.equal(only(f), undefined);
  assert.equal(call(f).checks.first, true, 'that read doesn’t count: the agent wasn’t waiting for it');
});
