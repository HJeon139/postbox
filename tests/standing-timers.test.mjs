// When the standing-ask reader reads: a quiet wait after the person’s words, restarted by each new one, one call at a
// time per thread, and none once Postbox closes (server/standing-timers.mjs, #2310).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Bus } from '../server/bus.mjs';
import { answeringFor } from '../server/stand-in-away.mjs';
import { stopStanding, watchStanding } from '../server/standing-timers.mjs';
import { add, agent, readIn, room, said } from './standing-fake.mjs';

/** A fake room that hears its items land, with timers a test ends by hand. @param {any[]} [answers] */
function watched(answers = [{ keep: [] }]) {
  const items = /** @type {any[]} */ ([]);
  const { rt } = room(items, answers);
  /** @type {{ fn: () => void, ms: number, cleared: boolean }[]} */
  const timers = [];
  const bus = new Bus();
  const config = {
    setTimer: (/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      const t = { fn, ms, cleared: false };
      timers.push(t);
      return t;
    },
  };
  const live = /** @type {any} */ ({ ...rt, bus, config });
  watchStanding(live);
  const land = (/** @type {any} */ it) => {
    add(items, [it]);
    bus.emit('item.added', { threadId: 'th', item: items.at(-1), thread: { id: 'th' } });
  };
  const pending = () => timers.filter((t) => !t.cleared && !t.done);
  const end = async () => {
    const [t] = pending();
    t.done = true;
    t.fn();
    await new Promise((r) => setImmediate(r));
  };
  return { rt: live, items, timers, land, pending, end };
}

// clearTimeout on a fake timer: mark it, as the real one would stop it.
const realClear = globalThis.clearTimeout;
globalThis.clearTimeout = /** @type {any} */ (
  (/** @type {any} */ t) => {
    if (t && typeof t === 'object' && 'cleared' in t) t.cleared = true;
    else realClear(t);
  }
);

test('the person’s message starts a quiet wait of 5 seconds, each new one restarts it, and its end reads them once', async () => {
  const w = watched();
  w.land(said('it_1', 'Record the build.'));
  w.land(said('it_2', 'And keep it short.'));
  assert.equal(w.pending().length, 1, 'one wait, restarted');
  assert.equal(w.timers[0].ms, 5_000);
  assert.ok(w.timers[0].cleared);
  await w.end();
  assert.deepEqual(w.rt.prompts.map(readIn), [['it_1', 'it_2']]);
});

test('an agent’s message, a command, Postbox’s own line in the person’s voice and the stand-in’s answer start no wait', () => {
  const w = watched();
  w.land(agent('it_a', 'Done.'));
  w.land(said('it_c', '/compact'));
  w.land({ id: 'it_v', kind: 'voice', text: 'Allowed: git push' });
  answeringFor(w.rt, 'it_blk', () => w.land({ id: 'it_s', kind: 'voice', text: 'Approved', blockItemId: 'it_blk' }));
  w.land({ id: 'it_s2', kind: 'voice', text: 'Approved', blockItemId: 'it_b2', standIn: true });
  assert.equal(w.timers.length, 0);
  w.land({ id: 'it_ans', kind: 'voice', text: 'Asked for changes: the post', blockItemId: 'it_b3' });
  assert.equal(w.timers.length, 1, 'the person’s answer to a block does');
});

test('one call at a time: a wait that ends during a call starts again when it ends, and words left wait again', async () => {
  /** @type {(v: any) => void} */
  let answer = () => {};
  const w = watched();
  w.rt.standing = (/** @type {string} */ prompt) => {
    w.rt.prompts.push(prompt);
    return new Promise((r) => {
      answer = r;
    });
  };
  w.land(said('it_1', 'Record the build.'));
  await w.end();
  w.land(said('it_2', 'x'.repeat(6_000)));
  await w.end();
  assert.equal(w.rt.prompts.length, 1, 'no second call while the first runs');
  answer({ text: '{"keep":[]}' });
  await new Promise((r) => setImmediate(r));
  assert.equal(w.pending().length, 1, 'it waits again once the call ends');
  await w.end();
  answer({ text: '{"keep":[]}' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(w.rt.prompts.map(readIn), [['it_1'], ['it_2']]);
  assert.equal(w.pending().length, 1, 'the rest of the long one waits for its own call');
  await w.end();
  answer({ text: '{"keep":[]}' });
  await new Promise((r) => setImmediate(r));
  assert.equal(w.rt.prompts.length, 3);
  assert.equal(w.pending().length, 0, 'nothing left, no wait');
});

test('a failed call doesn’t wait again by itself, a closed store makes no call, and Postbox’s close clears every wait', async () => {
  const w = watched([null]);
  w.land(said('it_1', 'Record the build.'));
  await w.end();
  assert.equal(w.rt.prompts.length, 1);
  assert.equal(w.pending().length, 0, 'the next of the person’s words reads again');
  w.rt.store.writable = false;
  w.land(said('it_2', 'Go on.'));
  await w.end();
  assert.equal(w.rt.prompts.length, 1);
  w.rt.store.writable = true;
  w.land(said('it_3', 'Go on.'));
  stopStanding(w.rt);
  assert.equal(w.pending().length, 0);
  w.land(said('it_4', 'Go on.'));
  assert.equal(w.pending().length, 0, 'none starts after');
});
