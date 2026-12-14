import assert from 'node:assert/strict';
import { test } from 'node:test';
import { minutesOf, spanOf } from '../src/times.mjs';

test('a time is minutes after midnight, in either way the desk writes it', () => {
  assert.equal(minutesOf('14:30'), 870);
  assert.equal(minutesOf('2:30 pm'), 870);
  assert.equal(minutesOf('12:05 am'), 5);
  assert.equal(minutesOf('12:00 pm'), 720);
});

test('a time that isn’t one is refused, with the text it was given', () => {
  assert.throws(() => minutesOf('25:00'), /25:00/);
  assert.throws(() => minutesOf('half two'), /half two/);
});

test('a booking’s span ends after it starts, and midnight ends a day', () => {
  assert.deepEqual(spanOf({ start: '09:00', end: '10:30' }), { from: 540, to: 630 });
  assert.deepEqual(spanOf({ start: '22:00', end: '00:00' }), { from: 1320, to: 1440 });
  assert.throws(() => spanOf({ start: '10:00', end: '09:00' }), /ends before it starts/);
});
