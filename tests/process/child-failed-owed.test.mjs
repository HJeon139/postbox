// A temporary agent whose task turn failed, and that worked again in a wake it set, still owes its task (#2646): the
// failure stays the person’s need, so it closes as failed, and its parent hears why, as for one still failed (#2548).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fireScheduledWake } from '../../server/scheduled-wakes.mjs';
import { childSession, setup, sleep, start, turnsOf, until, waits } from './child-room.mjs';

test('#2646 one whose task turn failed, then whose own wake went well, closes as failed, and its parent hears why', async () => {
  const r = setup();
  r.play.child.push(
    async (c) => {
      assert.equal(c.tools.schedule_wake({ in_minutes: 60, note: 'Look again' }).ok, true);
      throw new Error('The model isn’t available.');
    },
    async (c) => c.text('Looked again: nothing new.'),
  );
  start(r);
  await waits(r);
  assert.equal(childSession(r).state, 'failed', 'the wake it set holds it');
  const [sc] = Object.values(r.store.state.schedules);
  await sleep(2); // a good end in the failed reply’s own millisecond reads as before it (worked-past.mjs)
  clearTimeout(r.rt.timers.get(/** @type {any} */ (sc).id));
  fireScheduledWake(r.rt, sc);
  await until(() => turnsOf(r, 'child').length === 2, 'its wake to run');
  await r.gone();
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /failed before it finished the task you gave it \(The model isn’t available\.\)/);
});

test('#2646 one whose own wake failed, then whose next wake went well, closes as finished: that failure owed no one', async () => {
  const r = setup();
  const again = (/** @type {any} */ c) => assert.equal(c.tools.schedule_wake({ in_minutes: 60, note: 'Look again' }).ok, true);
  r.play.child.push(
    async (c) => {
      again(c);
      c.text('Done; I’ll look again.');
    },
    async (c) => {
      again(c);
      throw new Error('The model isn’t available.');
    },
    async (c) => c.text('Looked again: nothing new.'),
  );
  start(r);
  await waits(r);
  for (const n of [2, 3]) {
    const [sc] = Object.values(r.store.state.schedules);
    await sleep(2); // a good end in the failed reply’s own millisecond reads as before it (worked-past.mjs)
    clearTimeout(r.rt.timers.get(/** @type {any} */ (sc).id));
    fireScheduledWake(r.rt, sc);
    await until(() => turnsOf(r, 'child').length === n && !r.rt.turns.has(childSession(r)?.id), `wake ${n - 1} to end`);
  }
  await r.gone();
  assert.equal(r.line().state, 'done');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /finished the task you gave it/);
});
