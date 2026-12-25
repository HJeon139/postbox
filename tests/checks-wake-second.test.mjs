// GitHub’s times are whole seconds, and its timelineItems(since:) leaves out since’s own second (#2643). A checks wake
// asks from the second before, and news an earlier wait told in that second isn’t news again.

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

test('news in the second of the last wait’s firing read reaches the next wait once: what came after it, not what it told', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T17:00:00.100Z') });
  const f = setup();
  t.after(() => clear(f));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const running = [{ name: 'build', bucket: 'pending' }];
  // A review at 17:01:00.2; the read at 17:01:00.4 fires the wake with it.
  const review = { kind: 'review', at: '2026-12-24T17:01:00Z', by: 'integrator', state: 'COMMENTED' };
  t.mock.timers.setTime(Date.parse('2026-12-24T17:01:00.400Z'));
  await pollChecks(
    f.rt,
    only(f).id,
    (_rt, id) => f.rt.cancelSchedule(id),
    async () => ({ checks: running, news: [review] }),
  );
  assert.equal(only(f), undefined, 'the review fired it');
  // A label at 17:01:00.7, in the same second, after that read; the agent calls again at 17:03.
  const label = { kind: 'labeled', at: '2026-12-24T17:01:00Z', label: 'ready for integrator' };
  t.mock.timers.setTime(Date.parse('2026-12-24T17:03:00Z'));
  scheduleWakeTool(f.rt, f.alpha.id, { checks: 'acme/web#12' }, gh);
  const next = only(f);
  assert.equal(next.checks.since, Date.parse('2026-12-24T17:01:00Z'));
  const fired = [];
  await pollChecks(
    f.rt,
    next.id,
    (_rt, id) => fired.push(id),
    async () => ({ checks: running, news: [review, label] }),
  );
  assert.deepEqual(fired, [next.id], 'the label is news');
  assert.equal(
    only(f).note,
    'acme/web#12, from GitHub, not from the room: the label “ready for integrator” was added. Its checks haven’t ended.',
    'the review isn’t told twice',
  );
});
