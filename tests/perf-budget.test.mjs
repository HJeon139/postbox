import assert from 'node:assert/strict';
import test from 'node:test';
import { misses, PAGE_ELEMENTS, timingOf } from '../tools/perf/budget.mjs';
import { conditions } from '../tools/perf/probes.mjs';
import { perfRoomItems } from '../tools/uat/perf-room.mjs';

const within = { items: 1000, elements: PAGE_ELEMENTS, timings: { 'key to paint': timingOf([20, 100]) } };

test('a room at both budgets misses nothing', () => {
  assert.deepEqual(misses(within, { timings: true }), []);
});

test('one element over the budget fails, whether or not timings gate', () => {
  for (const timings of [true, false])
    assert.match(misses({ ...within, elements: PAGE_ELEMENTS + 1 }, { timings }).join(), /5,001 elements mounted, over the budget of 5,000/);
});

test('a p95 past 100 ms fails only the run that gates timings', () => {
  const slow = { ...within, timings: { 'start-up': timingOf([101]) } };
  assert.deepEqual(misses(slow, { timings: false }), []);
  assert.deepEqual(misses(slow, { timings: true }), ['1,000 items: start-up p95 is 101 ms, over 100 ms.']);
});

test('a probe that read nothing fails rather than passing as fast', () => {
  const blind = { items: 1000, elements: 0, timings: { 'a one-screen scroll': timingOf([]) } };
  assert.deepEqual(misses(blind, { timings: false }), ['1,000 items: no elements were counted.', '1,000 items: a one-screen scroll has no reading.']);
});

test('the perf room opens on a review, an app and a table, at each size', () => {
  for (const count of [1000, 10_000, 100_000]) {
    const last = perfRoomItems(count)
      .slice(-4)
      .map((i) => i.block?.type);
    assert.deepEqual(
      ['review', 'app', 'table'].filter((t) => !last.includes(t)),
      [],
      `${count} items end in ${last}`,
    );
  }
});

test('a run’s conditions name the lag its events were held back by, and leave it out when there was none', () => {
  // CI’s late pass holds every event 300 ms: “a new message while following” read 307 ms p95 there, which isn’t the page.
  assert.equal(conditions({ env: { POSTBOX_STREAM_LAG: '300' } })().streamLagMs, 300);
  for (const env of [{}, { POSTBOX_STREAM_LAG: '' }, { POSTBOX_STREAM_LAG: '0' }])
    assert.equal(Object.hasOwn(conditions({ env })(), 'streamLagMs'), false, JSON.stringify(env));
});
