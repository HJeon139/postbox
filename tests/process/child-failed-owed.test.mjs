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

/** Fires the wake the child set, a moment after its failed reply, so the good end reads as after it (worked-past.mjs). @param {any} r */
async function fireWake(r) {
  const [sc] = Object.values(r.store.state.schedules);
  await sleep(2);
  clearTimeout(r.rt.timers.get(/** @type {any} */ (sc).id));
  fireScheduledWake(r.rt, sc);
  await until(() => turnsOf(r, 'child').length === 2 && !r.rt.turns.has(childSession(r)?.id), 'its wake to end');
}

test('#2646 one that owes its failed task turn, with its own review still waiting for the person, stays until they answer it', async () => {
  const r = setup();
  r.play.child.push(async (c) => {
    assert.equal(c.tools.schedule_wake({ in_minutes: 60, note: 'Look again' }).ok, true);
    const block = { id: 'own-1', type: 'review', version: 1, fallback: 'Read my draft', format: 'markdown', content: '# Draft', required: ['you'] };
    assert.equal(c.tools.show_block({ block }).ok, true);
    throw new Error('The model isn’t available.');
  });
  start(r);
  await waits(r);
  await fireWake(r);
  await sleep(60);
  const se = childSession(r);
  assert.ok(se && !r.rt.delivery.leaving.has(se.id), 'it is still here, and not leaving');
  assert.equal(se.state, 'needs', 'its failure is owed');
  assert.equal(se.needs?.kind, 'failed');
  const own = () => r.store.items(r.child().child.topicId).find((/** @type {any} */ i) => i.block?.id === 'own-1');
  // Their answer starts a turn that moves on past its failed one (turn-new.mjs, movesOn), so it closes as finished, as on main.
  r.rt.act(r.child().child.topicId, own().id, 'submit', { verdict: 'approve' });
  await r.gone();
  assert.equal(r.line().state, 'done');
  await until(() => r.results().length === 1, 'its parent to hear');
});

test('#2646 one that owes its failed task turn closes as failed though a teammate hasn’t answered it, as one still failed does', async () => {
  const r = setup();
  r.play.critic.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  r.play.child.push(
    async (c) => {
      assert.equal(c.tools.schedule_wake({ in_minutes: 60, note: 'Look again' }).ok, true);
      throw new Error('The model isn’t available.');
    },
    async (c) => c.text('@critic tabs or spaces?'),
  );
  start(r);
  await waits(r);
  await fireWake(r);
  await r.gone();
  assert.ok(turnsOf(r, 'critic').length, 'its teammate had the question');
  assert.equal(r.line().state, 'failed');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /failed before it finished the task you gave it \(The model isn’t available\.\)/);
});
