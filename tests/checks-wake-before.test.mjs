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
  assert.match(r.message, /if one had failed or been canceled, the first read, within a minute, wakes you with it\./);
  assert.doesNotMatch(r.message, /don’t look yourself/);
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
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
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

test('a later wait isn’t woken by checks that had failed before its last wait last looked', async (t) => {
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
  assert.match(r.message, /Checks that had ended before your last wait on it last looked don’t wake you\./);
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
