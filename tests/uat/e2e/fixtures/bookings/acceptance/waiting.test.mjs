import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWaitingList } from '../src/waiting.mjs';

const slot = { room: 'Oak', date: '2026-12-14', start: '09:00', end: '10:00' };

test('whoever asked first for a slot gets it when it’s given up', () => {
  const list = createWaitingList();
  list.ask('Ines', slot);
  list.ask('Tomas', slot);
  assert.equal(list.givenUp(slot), 'Ines');
  assert.equal(list.givenUp(slot), 'Tomas');
  assert.equal(list.givenUp(slot), null);
});

test('asking twice keeps the first place, and a slot that covers the one asked for counts', () => {
  const list = createWaitingList();
  list.ask('Ines', { ...slot, start: '09:15', end: '09:45' });
  list.ask('Tomas', slot);
  list.ask('Ines', { ...slot, start: '09:15', end: '09:45' });
  assert.equal(list.givenUp(slot), 'Ines');
  assert.equal(list.givenUp({ ...slot, end: '09:30' }), null);
});
