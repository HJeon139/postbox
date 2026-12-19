// schedule_wake { checks } (#1614): an agent waits for a pull request’s checks at no cost. Postbox reads them with gh
// between turns, and wakes the agent once, when they’ve all ended, with what they found. Timed wakes to look at the
// checks cost a turn each, and found nothing new in 5 of 5 rooms (tests/uat/e2e/experiments/steering, waste-ci-poll).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checksOf, ghChecksArgs, pollChecks, summarizeChecks } from '../server/checks-wake.mjs';
import { scheduleWakeTool } from '../server/schedule-tools.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import { setup } from './side-threads-fixture.mjs';

const clear = (f) => {
  for (const sc of Object.values(f.store.state.schedules)) f.rt.cancelSchedule(sc.id);
};
const only = (f) => Object.values(f.store.state.schedules)[0];
const line = (f, sc) => f.store.items(f.t.id).find((i) => i.scheduleId === sc.id);
const HOUR = 3600_000;

test('a pull request is named by its GitHub URL or as owner/name#number, and nothing else', () => {
  assert.deepEqual(checksOf('https://github.com/acme/web/pull/12'), { repo: 'acme/web', number: 12 });
  assert.deepEqual(checksOf('https://github.com/acme/web/pull/12/checks'), { repo: 'acme/web', number: 12 });
  assert.deepEqual(checksOf('acme/web.js#7'), { repo: 'acme/web.js', number: 7 });
  for (const bad of [
    '12',
    'acme/web#0',
    '../web#3',
    'acme/web#3 --jq .',
    'https://example.com/acme/web/pull/1',
    'http://github.com/acme/web/pull/1',
    '-R acme/web#1',
    '',
  ])
    assert.equal(checksOf(bad), null, bad);
});

test('gh is given the pull request and its repository as arguments, and asked only to read', () => {
  assert.deepEqual(ghChecksArgs({ repo: 'acme/web', number: 12 }), ['pr', 'checks', '12', '--repo', 'acme/web', '--json', 'name,bucket']);
});

test('the checks have ended once none is pending, and what they found names each one that failed', () => {
  assert.equal(
    summarizeChecks([
      { name: 'build', bucket: 'pass' },
      { name: 'e2e', bucket: 'pending' },
    ]),
    null,
  );
  assert.equal(
    summarizeChecks([
      { name: 'build', bucket: 'pass' },
      { name: 'lint', bucket: 'skipping' },
    ]),
    'all 2 passed or were skipped',
  );
  assert.equal(
    summarizeChecks([
      { name: 'build', bucket: 'pass' },
      { name: 'e2e', bucket: 'fail' },
      { name: 'deploy', bucket: 'cancel' },
    ]),
    '2 of 3 failed or were canceled: e2e, deploy',
  );
  assert.equal(summarizeChecks([]), 'it has no checks');
});

test('schedule_wake with checks waits on them, not a time: its line says so, and the answer says how it ends', (t) => {
  const f = setup();
  t.after(() => clear(f));
  const before = Date.now();
  const r = scheduleWakeTool(f.rt, f.alpha.id, { checks: 'https://github.com/acme/web/pull/12', note: 'Merge if green.' });
  assert.equal(r.ok, true, r.message);
  assert.match(r.message, /when acme\/web#12’s checks end/);
  const sc = only(f);
  assert.deepEqual(sc.checks, { repo: 'acme/web', number: 12 });
  assert.ok(sc.at >= before + 6 * HOUR - 1000, 'with no in_minutes it gives up after 6 hours');
  assert.equal(line(f, sc).checks, 'acme/web#12');
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true, 'Postbox reads the checks from now on');
  f.rt.rearmSchedules();
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true, 'and again after a restart');
  f.rt.cancelSchedule(sc.id);
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), false, 'until the wake is canceled');
});

test('schedule_wake refuses checks it can’t read, saying the forms it takes, and schedules nothing', (t) => {
  const f = setup();
  t.after(() => clear(f));
  const r = scheduleWakeTool(f.rt, f.alpha.id, { checks: '12' });
  assert.equal(r.ok, false);
  assert.match(r.message, /github\.com\/owner\/name\/pull\/12/);
  assert.match(r.message, /owner\/name#12/);
  assert.equal(Object.keys(f.store.state.schedules).length, 0);
});

test('checks still running wake no one; once they end, the agent is woken once, with what they found', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12', note: 'Merge if green.' });
  const sc = only(f);
  const fired = [];
  const fire = (_rt, id) => fired.push(id);
  await pollChecks(f.rt, sc.id, fire, async () => [{ name: 'build', bucket: 'pending' }]);
  assert.deepEqual(fired, []);
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true, 'it looks again later');
  const ended = Date.now();
  await pollChecks(f.rt, sc.id, fire, async () => [{ name: 'build', bucket: 'fail' }]);
  assert.deepEqual(fired, [sc.id]);
  const now = only(f);
  assert.match(now.note, /^Merge if green\./);
  assert.match(now.note, /acme\/web#12’s checks ended: 1 of 1 failed or were canceled: build/);
  assert.ok(now.at >= ended, 'it’s due now, not at the 6-hour limit');
  assert.ok(line(f, now).at >= ended, 'and its line says when it woke');
});

test('a read that fails wakes the agent with the reason, so it can look itself', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' });
  const sc = only(f);
  const fired = [];
  await pollChecks(
    f.rt,
    sc.id,
    (_rt, id) => fired.push(id),
    async () => {
      throw new Error('Could not resolve to a PullRequest with the number of 12.');
    },
  );
  assert.deepEqual(fired, [sc.id]);
  assert.match(only(f).note, /couldn’t read acme\/web#12’s checks: Could not resolve to a PullRequest/);
});

test('while writes are closed, no read is made and nothing fires: it’s read again a minute later', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' });
  const sc = only(f);
  f.store.writable = false;
  let reads = 0;
  await pollChecks(
    f.rt,
    sc.id,
    () => assert.fail('no wake while closed'),
    async () => {
      reads++;
      return [{ name: 'build', bucket: 'pass' }];
    },
  );
  f.store.writable = true;
  assert.equal(reads, 0);
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), true, 'it reads again later');
});

test('a canceled wake isn’t read again', async (t) => {
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' });
  const sc = only(f);
  f.rt.cancelSchedule(sc.id);
  let reads = 0;
  await pollChecks(
    f.rt,
    sc.id,
    () => assert.fail('no wake'),
    async () => {
      reads++;
      return [];
    },
  );
  assert.equal(reads, 0);
  assert.equal(f.rt.timers.has(`${sc.id}:checks`), false, 'and nothing is left armed');
});

test('schedule_wake’s definition offers checks, and in_minutes is no longer required', () => {
  const def = TOOL_DEFS.find((d) => d.name === 'schedule_wake');
  assert.equal(def.inputSchema.properties.checks.type, 'string');
  assert.deepEqual(def.inputSchema.required ?? [], []);
  assert.match(def.description, /checks/);
});
