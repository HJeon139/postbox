// What a checks wake makes of the checks as they were when it was called (#2643). Checks that had ended aren’t news to
// a wait for a review, but an agent whose CI failed during the turn that pushed must still hear of it.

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
const iso = (ms) => new Date(ms).toISOString();

test('checks that had failed before an agent’s first wait on the pull request wake it at the first read', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const r = scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  assert.match(r.message, /If one had failed or been canceled, the first read that finds none still running wakes you with it, within a minute if none is\./);
  assert.doesNotMatch(r.message, /don’t look yourself/);
  assert.match(r.message, /tells you of each of these, so you needn’t look for them yourself\./);
  assert.doesNotMatch(r.message, /so you needn’t look yourself/, 'checks that passed before the call don’t wake it');
  const sc = only(f);
  const fired = [];
  const red = [
    { name: 'lint', bucket: 'pass', completedAt: iso(Date.now() - 120_000) },
    { name: 'build', bucket: 'fail', completedAt: iso(Date.now() - 60_000) },
  ];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: red, news: [] }),
  );
  assert.deepEqual(fired, [sc.id], 'it fires at the first read, not at the 6-hour limit');
  assert.match(only(f).note, /acme\/web#12’s checks ended: 1 of 2 failed or were canceled/);
});

test('checks that had all passed before an agent’s first wait don’t wake it: it waits for a review', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const r = scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  assert.match(r.message, /Checks that had all passed before now don’t wake you,/);
  const sc = only(f);
  const fired = [];
  const green = [{ name: 'build', bucket: 'pass', completedAt: iso(Date.now() - 60_000) }];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: green, news: [] }),
  );
  assert.deepEqual(fired, []);
});

test('a later wait isn’t woken by checks that had failed before its last wait last read them', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const red = [{ name: 'build', bucket: 'fail', completedAt: iso(Date.now() - 60_000) }];
  await pollChecks(
    f.rt,
    only(f).id,
    (_rt, id) => f.rt.cancelSchedule(id),
    async () => ({ checks: red, news: [] }),
  );
  assert.equal(only(f), undefined, 'the first wait fired with the failure');
  const r = scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  assert.match(
    r.message,
    /Checks that had ended before your last wait on it last read them \(or, if it never could, before where that wait’s checks started from\) don’t wake you, nor does a commit status that hasn’t changed since Postbox last read it for you/,
  );
  assert.match(r.message, /or a label change, does, from where your last wait on it left off, or else from now/);
  const next = only(f);
  assert.equal(next.checks.first, undefined);
  const fired = [];
  await pollChecks(
    f.rt,
    next.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: red, news: [] }),
  );
  assert.deepEqual(fired, [], 'the agent heard of that failure already');
});

test('a pull request with no checks wakes an agent’s first wait on it at the first read, as before #2643', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const r = scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  assert.match(r.message, /If it has no checks, the first read wakes you to say so\./);
  const sc = only(f);
  const fired = [];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: [], news: [] }),
  );
  assert.deepEqual(fired, [sc.id], 'it fires in a minute, not at the 6-hour limit');
  assert.match(only(f).note, /acme\/web#12’s checks ended: it has no checks\./);
});

/** Has the agent wait on acme/web#12 once, and that wait read these checks, so its next call is a later wait. */
async function waitedOnce(f, checks) {
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  await pollChecks(
    f.rt,
    only(f).id,
    (_rt, id) => f.rt.cancelSchedule(id),
    async () => ({ checks, news: [] }),
  );
  clear(f);
}

test('a commit status that hasn’t changed since the wait’s first read isn’t news, read after read (#2643)', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  // gh gives a commit status no end time; the other checks ended an hour before.
  const status = (bucket) => ({ name: 'ci/jenkins', bucket, completedAt: '0001-01-01T00:00:00Z' });
  const old = { name: 'build', bucket: 'pass', completedAt: iso(Date.now() - 3600_000) };
  await waitedOnce(f, [old, status('pass')]);
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  for (let i = 0; i < 3; i++) await pollChecks(f.rt, sc.id, fire, async () => ({ checks: [old, status('pass')], news: [] }));
  assert.deepEqual(fired, [], 'a wait for a review waits on');
  assert.deepEqual(only(f).checks.seen, { 'ci/jenkins': 'pass' }, 'what the first read saw is kept on the schedule, so a restart keeps it');
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: [old, status('pending')], news: [] }));
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: [old, status('fail')], news: [] }));
  assert.deepEqual(fired, [sc.id], 'once the status runs again and ends, it fires');
  assert.match(only(f).note, /1 of 2 failed or were canceled/);
});

test('a commit status that appears after a later wait’s last look wakes it, at its first read or after', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const status = (name, bucket) => ({ name, bucket, completedAt: '0001-01-01T00:00:00Z' });
  await waitedOnce(f, []);
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  const sc = only(f);
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: [status('ci/a', 'pass')], news: [] }));
  assert.deepEqual(fired, [sc.id], 'ci/a wasn’t there when the last wait last read');
  clear(f);
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const next = only(f);
  await pollChecks(f.rt, next.id, fire, async () => ({ checks: [status('ci/a', 'pass')], news: [] }));
  assert.deepEqual(fired, [sc.id], 'ci/a is as the wait before last read it');
  await pollChecks(f.rt, next.id, fire, async () => ({ checks: [status('ci/a', 'pass'), status('ci/b', 'pass')], news: [] }));
  assert.deepEqual(fired, [sc.id, next.id], 'ci/b wasn’t there at the first read');
});

test('a later wait is woken by a commit status that failed between its last wait’s last read and its first read', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  const status = (bucket) => ({ name: 'ci/jenkins', bucket, completedAt: '0001-01-01T00:00:00Z' });
  await waitedOnce(f, [status('pass')]);
  // The agent pushes a fix, and the status fails during that turn, before it calls again.
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  assert.deepEqual(sc.checks.seen, { 'ci/jenkins': 'pass' }, 'it starts from what the last wait last read');
  const fired = [];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: [status('fail')], news: [] }),
  );
  assert.deepEqual(fired, [sc.id], 'it fires at the first read, not at the 6-hour limit');
  assert.match(only(f).note, /1 of 1 failed or were canceled, named on GitHub “ci\/jenkins”/);
});

test('a check that had failed before an agent’s first wait wakes it once none is still running', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  const build = { name: 'build', bucket: 'fail', completedAt: iso(Date.now() - 60_000) };
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: [build, { name: 'lint', bucket: 'pending' }], news: [] }));
  assert.deepEqual(fired, [], 'lint is still running');
  const lint = { name: 'lint', bucket: 'pass', completedAt: iso(Date.now()) };
  await pollChecks(f.rt, sc.id, fire, async () => ({ checks: [build, lint], news: [] }));
  assert.deepEqual(fired, [sc.id]);
  assert.match(only(f).note, /1 of 2 failed or were canceled, named on GitHub “build”/);
});
