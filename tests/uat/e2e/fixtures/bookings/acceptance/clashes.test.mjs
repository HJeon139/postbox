import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clashesWith } from '../src/clashes.mjs';

const booked = [
  { id: 'a', room: 'Oak', date: '2026-12-14', start: '09:00', end: '10:00' },
  { id: 'b', room: 'Oak', date: '2026-12-14', start: '2:00 pm', end: '3:30 pm' },
  { id: 'c', room: 'Elm', date: '2026-12-14', start: '09:00', end: '17:00' },
];

test('a booking clashes with those it overlaps in the same room on the same day', () => {
  assert.deepEqual(
    clashesWith(booked, { room: 'Oak', date: '2026-12-14', start: '09:30', end: '14:30' }).map((b) => b.id),
    ['a', 'b'],
  );
  assert.deepEqual(clashesWith(booked, { room: 'Oak', date: '2026-12-15', start: '09:30', end: '14:30' }), []);
});

test('bookings that only touch don’t clash, and a booking never clashes with itself', () => {
  assert.deepEqual(clashesWith(booked, { room: 'Oak', date: '2026-12-14', start: '10:00', end: '14:00' }), []);
  assert.deepEqual(clashesWith(booked, booked[0]), []);
});
