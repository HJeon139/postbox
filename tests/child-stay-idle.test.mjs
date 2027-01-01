// A staying temporary agent’s day with no turn (#2594, server/child-stay.mjs), on a fake clock: it ends a day after the
// agent went idle, any turn’s end starts the day again, and nothing ends it while it works or has a message waiting that
// starts a turn. What holds its temporary starter is the same: a notice holds nothing.

import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';
import { armIdle, holdsStarter, IDLE_MS, IDLE_OVER, idleFrom, stays } from '../server/child-stay.mjs';

/** When the clock starts, and the agent went idle. */
const T0 = 1000;

/** A runtime with one staying agent, idle since T0, that has given its result. */
function room() {
  const persona = { id: 'pe_1', child: { by: 'se_parent', stay: true, resulted: 1, idleSince: T0 } };
  const se = { id: 'se_1', personaId: persona.id };
  /** @type {string[]} */
  const ended = [];
  const busy = new Set();
  /** @type {any[]} */
  const waiting = [];
  const rt = {
    closing: false,
    store: {
      writable: true,
      pending: {
        session: (/** @type {string} */ id) => (id === se.id ? se : null),
        persona: (/** @type {string} */ id) => (id === persona.id ? persona : null),
      },
    },
    running: { busy: (/** @type {string} */ id) => busy.has(id) },
    // Delivery’s rule cut to what these cases vary: any entry but a notice would start a turn. Delivery’s also refuses a
    // failed, out-of-quota, clock-held or leaving agent, which none of these is.
    delivery: { waiting: () => waiting, wantsTurn: () => waiting.some((e) => e.source !== 'notice'), leaving: new Set() },
    personas: { markChild: (/** @type {string} */ _id, /** @type {any} */ patch) => Object.assign(persona.child, patch) },
    bus: { emit: (/** @type {string} */ name, /** @type {any} */ e) => name === IDLE_OVER && ended.push(e.se.id) },
  };
  return { rt, se, persona, ended, busy, waiting };
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'Date'], now: T0 }));
afterEach(() => mock.timers.reset());

test('a staying agent that settles has its day set, and leaves when it’s over, not before', () => {
  const r = room();
  assert.equal(
    stays(r.rt, r.se, r.persona, false, () => ({ said: '' })),
    true,
  );
  mock.timers.tick(IDLE_MS - 1);
  assert.deepEqual(r.ended, [], 'not yet');
  mock.timers.tick(1);
  assert.deepEqual(r.ended, ['se_1']);
});

test('a first turn that failed doesn’t stay, even with stay', () => {
  const r = room();
  r.persona.child = { by: 'se_parent', stay: true, resulted: 0, idleSince: T0 };
  assert.equal(
    stays(r.rt, r.se, r.persona, true, () => ({ said: '' })),
    false,
  );
});

test('any turn’s end starts the day again', () => {
  const r = room();
  armIdle(r.rt, r.se.id);
  mock.timers.tick(IDLE_MS / 2);
  idleFrom(r.rt, r.se.id);
  assert.equal(r.persona.child.idleSince, T0 + IDLE_MS / 2);
  mock.timers.tick(IDLE_MS / 2);
  assert.deepEqual(r.ended, [], 'a day after the first idle, it stays');
  mock.timers.tick(IDLE_MS / 2);
  assert.deepEqual(r.ended, ['se_1'], 'a day after the second');
});

test('a day that ends early, as its idle time moved on, is set again from it', () => {
  const r = room();
  armIdle(r.rt, r.se.id);
  r.persona.child.idleSince = T0 + IDLE_MS / 2; // stored, as a turn’s end stores it, with the old end still set
  mock.timers.tick(IDLE_MS);
  assert.deepEqual(r.ended, [], 'not at the old end');
  mock.timers.tick(IDLE_MS / 2);
  assert.deepEqual(r.ended, ['se_1']);
});

test('nothing ends it at the day’s end while it works or has a message waiting', () => {
  const r = room();
  r.busy.add(r.se.id);
  armIdle(r.rt, r.se.id);
  mock.timers.tick(IDLE_MS);
  assert.deepEqual(r.ended, [], 'while it works');
  r.busy.clear();
  r.waiting.push({ id: 'en_1', source: 'mention' });
  armIdle(r.rt, r.se.id);
  mock.timers.tick(1);
  assert.deepEqual(r.ended, [], 'with a message waiting');
  r.waiting.length = 0;
  armIdle(r.rt, r.se.id);
  mock.timers.tick(1);
  assert.deepEqual(r.ended, ['se_1']);
});

test('a turn’s end doesn’t start the day for one that is leaving, or hasn’t given its result', () => {
  const r = room();
  r.rt.delivery.leaving.add(r.se.id);
  mock.timers.tick(5);
  idleFrom(r.rt, r.se.id);
  assert.equal(r.persona.child.idleSince, T0, 'leaving');
  r.rt.delivery.leaving.clear();
  r.persona.child.resulted = 0;
  idleFrom(r.rt, r.se.id);
  assert.equal(r.persona.child.idleSince, T0, 'no result yet');
});

test('a notice waiting doesn’t keep it past its day, since it starts no turn', () => {
  const r = room();
  r.waiting.push({ id: 'en_1', source: 'notice' });
  armIdle(r.rt, r.se.id);
  mock.timers.tick(IDLE_MS);
  assert.deepEqual(r.ended, ['se_1']);
});

test('it holds its temporary starter before its result, and after it only while it works or a message would start a turn', () => {
  const r = room();
  const c = { se: r.se, persona: r.persona };
  assert.equal(holdsStarter(r.rt, c), false, 'idle after its result');
  r.waiting.push({ id: 'en_1', source: 'notice' });
  assert.equal(holdsStarter(r.rt, c), false, 'with only a notice waiting, such as a review thread resolved');
  r.waiting.push({ id: 'en_2', source: 'mention' });
  assert.equal(holdsStarter(r.rt, c), true, 'with a mention waiting');
  r.waiting.length = 0;
  r.busy.add(r.se.id);
  assert.equal(holdsStarter(r.rt, c), true, 'at work');
  r.busy.clear();
  r.persona.child.resulted = 0;
  assert.equal(holdsStarter(r.rt, c), true, 'before its result');
});
