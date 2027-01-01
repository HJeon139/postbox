// #2760: in the backlog run of 25 December @developer ended its turn to wait for its full check, and the tester moved on
// 17 s later, which ended the run and killed the check.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runningJobs, testerWait, WAIT_MAX_S } from '../tools/uat/turns.mjs';
import { onFakeClock } from './uat-fake-clock.mjs';

const withJob =
  (/** @type {number} */ until, job = {}) =>
  async () => {
    const jobs = [{ id: 'b1', label: 'npm run check', state: Date.now() < until ? 'running' : 'done', ...job }];
    const se = { id: 'se_d', handle: 'developer', threadId: 'th_x', state: 'idle', jobs };
    return { state: { threads: { th_x: { id: 'th_x', members: ['se_d'] } }, sessions: { se_d: se }, apps: {}, items: { th_x: [] } } };
  };

test('a wait lasts while an idle agent’s background job runs, for the seconds asked, and ends once the job does', async (t) => {
  const threads = { named: 0, threadsUnderTest: () => ['th_x'] };
  const took = (/** @type {number} */ until, /** @type {number} */ seconds) =>
    onFakeClock(t, async () => {
      const said = await testerWait({ seconds }, { ...threads, api: withJob(until) });
      return { said, ms: Date.now() };
    });
  const whole = await took(Infinity, 300);
  assert.equal(whole.ms, WAIT_MAX_S * 1000, 'past TESTER_WAIT_S, since only the job’s end wakes its agent');
  assert.equal(whole.said, '');
  const ended = await took(100_000, 300);
  assert.ok(ended.ms >= 100_000 && ended.ms < 104_000, `ended ${ended.ms} ms in, once the job did`);
});

test('the jobs that will wake their agent are named, not one the person kept or one that ended', async () => {
  const names = async (/** @type {number} */ until, job = {}) => runningJobs((await withJob(until, job)()).state, ['th_x']);
  assert.deepEqual(await names(Infinity), ['@developer’s “npm run check”']);
  assert.deepEqual(await names(Infinity, { kept: true }), []);
  // Kept by Postbox, not the person: these wake their agent at their end, unless the person stopped them.
  for (const own of [{ left: true }, { host: { hostId: 'h1', turn: 't1' } }]) {
    assert.deepEqual(await names(Infinity, { kept: true, ...own }), ['@developer’s “npm run check”']);
    assert.deepEqual(await names(Infinity, { kept: true, ...own, stopping: true }), []);
  }
  assert.deepEqual(await names(0), []);
});
