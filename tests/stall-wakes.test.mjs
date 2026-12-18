// #1746 (designs/508/1746-waiting-states.md, “One wake for stalled work”): a room with open progress steps and nothing
// run for 10 minutes wakes the agent that posted the oldest open block, once per block until the block changes.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStalls, stopStalls, watchStalls } from '../server/stall-wakes.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const MIN = 60_000;
const steps = (/** @type {string} */ second) => [
  { id: 'a', label: 'Build', state: 'done' },
  { id: 'b', label: 'Test', state: second },
  { id: 'c', label: 'Ship', state: 'pending' },
];
/** The wakes Postbox sent an agent for stalled work. @param {any} rt @param {string} sessionId */
const stallWakes = (rt, sessionId) => rt.delivery.inbox(sessionId).filter((/** @type {any} */ e) => e.source === 'check' && e.text === 'Stalled work');

/** A room where alpha posted ‘Release plan’ with open steps, and the time it was posted. */
function room() {
  const f = setup();
  const block = { id: 'plan', type: 'progress', version: 1, title: 'Release plan', fallback: 'Release plan', steps: steps('stalled') };
  const it = arrange.post(f.rt, f.t.id, { kind: 'block', sessionId: f.alpha.id, handle: 'alpha', valid: true, block });
  return { ...f, it, block, at: Date.now() };
}

test('a room stalled for 10 minutes wakes the open block’s agent once, naming the block', async () => {
  const { rt, alpha, beta, at } = room();
  assert.equal(checkStalls(rt, at + 5 * MIN).length, 0, 'not before 10 minutes');
  checkStalls(rt, at + 11 * MIN);
  const [wake, ...more] = stallWakes(rt, alpha.id);
  assert.equal(more.length, 0, 'one wake');
  assert.match(wake.message.text, /Nothing in this room has run for 10 minutes, and your progress block ‘Release plan’ \(plan\) still has open steps/);
  assert.equal(stallWakes(rt, beta.id).length, 0, 'not the agent that didn’t post it');
  await settle(rt);
});

test('two stalls on an unchanged block give one wake; an update to the block between them gives two', async () => {
  const { rt, t, alpha, it, block, at } = room();
  checkStalls(rt, at + 11 * MIN);
  await settle(rt);
  checkStalls(rt, at + 40 * MIN);
  assert.equal(stallWakes(rt, alpha.id).length, 1, 'an unchanged block wakes no one again');
  arrange.setItem(rt, t.id, it.id, { block: { ...block, steps: steps('running') } });
  checkStalls(rt, at + 60 * MIN);
  assert.equal(stallWakes(rt, alpha.id).length, 2, 'the updated block wakes its agent again');
  await settle(rt);
});

test('a room waiting on a scheduled wake, or with every step closed, wakes no one', async () => {
  const waiting = room();
  waiting.rt.schedule(waiting.beta.id, { inMs: 3 * 3600_000, note: 'check the release' });
  checkStalls(waiting.rt, waiting.at + 11 * MIN);
  assert.equal(stallWakes(waiting.rt, waiting.alpha.id).length, 0, 'a scheduled wake is waiting, not stalled');
  const done = room();
  const closed = done.block.steps.map((s) => ({ ...s, state: 'done' }));
  arrange.setItem(done.rt, done.t.id, done.it.id, { block: { ...done.block, steps: closed } });
  checkStalls(done.rt, done.at + 11 * MIN);
  assert.equal(stallWakes(done.rt, done.alpha.id).length, 0, 'no open step, no wake');
  for (const id of waiting.rt.timers.keys()) clearTimeout(waiting.rt.timers.get(id));
  await settle(waiting.rt);
});

test('an open block in a topic thread wakes its agent there, and a topic thread’s activity keeps the room from stalling', async () => {
  const f = setup();
  const root = arrange.post(f.rt, f.t.id, { kind: 'agent', sessionId: f.alpha.id, handle: 'alpha', text: 'Release' });
  const topic = arrange.putThread(f.rt, {
    id: 'th_topic',
    projectId: 'p1',
    title: 'Release',
    kind: 'topic',
    parentId: f.t.id,
    rootItemId: root.id,
    members: [],
    queue: [],
    hops: 0,
    createdAt: Date.now(),
  });
  const block = { id: 'plan', type: 'progress', version: 1, title: 'Release plan', fallback: 'Release plan', steps: steps('stalled') };
  arrange.post(f.rt, topic.id, { kind: 'block', sessionId: f.alpha.id, handle: 'alpha', valid: true, block });
  const at = Date.now();
  arrange.post(f.rt, topic.id, { kind: 'agent', sessionId: f.beta.id, handle: 'beta', text: 'still on it', at: at + 8 * MIN });
  assert.equal(checkStalls(f.rt, at + 11 * MIN).length, 0, 'a reply in the topic thread 3 minutes ago is activity');
  checkStalls(f.rt, at + 19 * MIN);
  const [wake, ...more] = stallWakes(f.rt, f.alpha.id);
  assert.equal(more.length, 0, 'one wake');
  assert.equal(wake.threadId, topic.id, 'it wakes the agent in the thread where its block is');
  assert.match(wake.message.text, /your progress block ‘Release plan’ \(plan\) still has open steps/);
  await settle(f.rt);
});

test('a block whose agent’s last turn the person stopped wakes no one until the room has new activity', async () => {
  const { rt, t, alpha, adapter } = setup();
  adapter.next.push(async (c, _m, se) => {
    await c.tools.show_block({
      block: {
        id: 'plan-stop',
        type: 'progress',
        version: 1,
        title: 'Stop plan',
        fallback: 'Stop plan',
        steps: [{ id: 'a', label: 'Work', state: 'running' }],
      },
    });
    const aborted = new Promise((r) => c.signal.addEventListener('abort', r, { once: true }));
    rt.stop(se.id, { by: 'you' });
    await aborted;
  });
  rt.sendMessage(t.id, { text: '@alpha start' });
  await settle(rt);
  for (let i = 0; i < 40 && rt.store.pending.session(alpha.id).state !== 'idle'; i++) await new Promise((r) => setTimeout(r, 10));
  const at = Date.now();
  assert.equal(checkStalls(rt, at + 11 * MIN).length, 0, 'the person’s Stop stays respected');
  arrange.post(rt, t.id, { kind: 'user', text: 'Continue', at: at + 12 * MIN });
  checkStalls(rt, at + 23 * MIN);
  assert.equal(stallWakes(rt, alpha.id).length, 1, 'new activity in the room clears the hold');
  await settle(rt);
});

test('an old room on upgrade or already stalled at watchStalls start wakes no one', async () => {
  const old = setup();
  const block = { id: 'plan-old', type: 'progress', version: 1, title: 'Old plan', fallback: 'Old plan', steps: steps('stalled') };
  const ago = Date.now() - 30 * 24 * 60 * MIN;
  arrange.post(old.rt, old.t.id, { kind: 'block', sessionId: old.alpha.id, handle: 'alpha', valid: true, block, at: ago });
  watchStalls(old.rt);
  assert.equal(checkStalls(old.rt, Date.now()).length, 0, 'a 30-day-old room is not woken on upgrade');
  stopStalls(old.rt);

  const restarted = setup();
  const recent = Date.now() - 15 * MIN;
  arrange.post(restarted.rt, restarted.t.id, { kind: 'block', sessionId: restarted.alpha.id, handle: 'alpha', valid: true, block, at: recent });
  watchStalls(restarted.rt);
  assert.equal(checkStalls(restarted.rt, Date.now()).length, 0, 'a room already stalled before restart is not woken again');
  stopStalls(restarted.rt);
  await settle(old.rt);
  await settle(restarted.rt);
});

test('stopping two agents still respects the person’s Stop until newer room activity', async () => {
  const { rt, t, alpha, beta, adapter } = setup();
  const hold = (/** @type {any} */ c) => new Promise((r) => c.signal.addEventListener('abort', r, { once: true }));
  /** @type {() => void} */
  let markShown = () => {};
  const shown = new Promise((/** @type {() => void} */ r) => {
    markShown = r;
  });
  adapter.next.push(
    async (c) => {
      await c.tools.show_block({
        block: {
          id: 'plan-two',
          type: 'progress',
          version: 1,
          title: 'Two stops',
          fallback: 'Two stops',
          steps: [{ id: 'a', label: 'Work', state: 'running' }],
        },
      });
      markShown();
      await hold(c);
    },
    async (c) => hold(c),
  );
  rt.sendMessage(t.id, { text: '@alpha @beta start' });
  await shown;
  for (let i = 0; i < 40 && !rt.turns.has(beta.id); i++) await new Promise((r) => setTimeout(r, 10));
  rt.stop(alpha.id, { by: 'you' });
  await new Promise((r) => setTimeout(r, 30));
  rt.stop(beta.id, { by: 'you' });
  await settle(rt);
  for (let i = 0; i < 40 && (rt.store.pending.session(alpha.id).state !== 'idle' || rt.store.pending.session(beta.id).state !== 'idle'); i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  const at = Date.now();
  assert.equal(checkStalls(rt, at + 11 * MIN).length, 0, 'stopping beta does not lift alpha’s Stop hold');
  arrange.post(rt, t.id, { kind: 'user', text: 'Continue', at: at + 12 * MIN });
  checkStalls(rt, at + 23 * MIN);
  assert.equal(stallWakes(rt, alpha.id).length, 1, 'real room activity lifts the hold');
  await settle(rt);
});

test('a restart within 10 minutes of a stall wake does not repeat the wake for the same unchanged block', async () => {
  const { rt, alpha, at } = room();
  checkStalls(rt, at + 11 * MIN);
  await settle(rt);
  assert.equal(stallWakes(rt, alpha.id).length, 1, 'first stall wake sent');
  // Simulate a restart within 10 minutes: fresh module instance with empty in-memory maps, same store.
  const fresh = await import(`../server/stall-wakes.mjs?restart=${Date.now()}`);
  fresh.watchStalls(rt);
  fresh.checkStalls(rt, Date.now() + 11 * MIN);
  fresh.stopStalls(rt);
  assert.equal(stallWakes(rt, alpha.id).length, 1, 'no repeat wake after restart for an unchanged block');
  await settle(rt);
});
