// #2590 (designs/architecture/stand-in.md, “Never against the person’s word” and “When a room is stuck on the
// person”): each check that keeps the stand-in from acting when the room moved on while it was asked, or when the
// person is about, holds on its own.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStandIn, setStandIn } from '../server/stand-in.mjs';
import { personAt } from '../server/stand-in-away.mjs';
import * as arrange from './arrange.mjs';
import { HOUR, look, MIN, room } from './stand-in-fixture.mjs';

/** A room whose model, as it is asked, does `meanwhile` to the room first, then picks SQLite. @param {(r: any) => void} meanwhile */
function asWhile(meanwhile) {
  /** @type {any} */
  let r;
  r = room({
    answer: () => {
      meanwhile(r);
      return { decision: 'answer', selected: ['b'], why: 'Speed.' };
    },
  });
  return r;
}

for (const [what, meanwhile, why] of /** @type {[string, (r: any) => void, string][]} */ ([
  ['the person stops the agent', (r) => arrange.setSession(r.rt, r.alpha.id, { stoppedAt: Date.now() + 1000, finishedAt: 0 }), 'the person stopped the agent'],
  ['the person turns the stand-in off', (r) => setStandIn(r.rt, r.t.id, false), 'the person turned the stand-in off'],
  ['the card changes', (r) => arrange.setItem(r.rt, r.t.id, r.card.id, { revision: 2 }), 'what it waited on changed'],
  [
    'the agent stops waiting on it',
    (r) => arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: r.asked.id, text: 'other' }, state: 'needs' }),
    'the agent no longer waits on it',
  ],
])) {
  test(`an answer is dropped when, while the stand-in is asked, ${what}`, async () => {
    const r = asWhile(meanwhile);
    await look(r.rt, r.at + 2 * HOUR);
    assert.equal(r.records()[0].outcome, 'dropped');
    assert.equal(r.records()[0].dropped, why);
    assert.equal(r.item().answered, undefined);
    assert.equal(r.lines().length, 0);
  });
}

/** A room quiet with @alpha’s open progress block, its card answered. @param {any} r */
function stalled(r) {
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  arrange.setSession(r.rt, r.alpha.id, { needs: null, state: 'idle' });
  const steps = [{ id: 's', label: 'Ship', state: 'pending' }];
  return arrange.post(r.rt, r.t.id, {
    kind: 'block',
    sessionId: r.alpha.id,
    handle: 'alpha',
    valid: true,
    block: { id: 'p', type: 'progress', version: 1, title: 'Plan', fallback: 'Plan', steps },
  });
}

test('a nudge for a stalled room is dropped when the room moves on while the stand-in is asked', async () => {
  /** @type {any} */
  let r;
  r = room({
    answer: () => {
      const said = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.beta.id, handle: 'beta', text: 'Picking it up.' });
      arrange.setItem(r.rt, r.t.id, said.id, { at: Date.now() + 1000 });
      return { decision: 'message', text: 'Go on.', why: 'Work is left.' };
    },
  });
  stalled(r);
  await look(r.rt, Date.now() + 2 * HOUR);
  assert.equal(r.records()[0].wait, 'stop');
  assert.equal(r.records()[0].dropped, 'the room moved on');
});

test('a paused run clock makes a room wait, not stall: the stand-in isn’t asked', async () => {
  const r = room();
  stalled(r);
  arrange.runClock(r.rt, r.alpha.id, { action: 'start', budgetS: 3600 });
  arrange.runClock(r.rt, r.alpha.id, { action: 'pause' });
  await look(r.rt, Date.now() + 2 * HOUR);
  assert.equal(r.prompts.length, 0);
  assert.equal(r.records().length, 0);
});

test('the stand-in’s own answers aren’t the person’s word: after three cards in a row it holds the fourth', async () => {
  const r = room();
  const handles = [r.beta, r.alpha, r.beta];
  for (let n = 0; n < 4; n++) {
    if (n) r.another(handles[n - 1], `Card ${n}?`, r.at + n * MIN);
    await look(r.rt, r.at + n * MIN + 2 * HOUR);
  }
  assert.deepEqual(
    r.records().map((/** @type {any} */ x) => x.outcome),
    ['answered', 'answered', 'answered', 'held'],
  );
});

test('a look while an ask is under way asks nothing more in that room, and the next wait comes after', async () => {
  const r = room();
  r.another(r.beta, 'Which format?', r.at + MIN);
  const first = checkStandIn(r.rt, r.at + 2 * HOUR, { after: HOUR });
  assert.equal(checkStandIn(r.rt, r.at + 2 * HOUR, { after: HOUR }).length, 0, 'one ask at a time in a conversation');
  await Promise.all(first);
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.prompts.length, 2);
  assert.match(r.prompts[1], /Which format\?/);
});

test('the person writing anywhere in Postbox within the hour is about: nothing is asked until an hour after', async () => {
  const r = room();
  arrange.setItem(r.rt, r.t.id, r.card.id, { at: r.at - 2 * HOUR });
  arrange.setItem(r.rt, r.t.id, r.asked.id, { at: r.at - 3 * HOUR });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: r.card.id, text: 'Which store?' }, state: 'needs' });
  await look(r.rt, r.at - 90 * MIN); // too soon for the card: this look only starts listening for the person
  const elsewhere = r.rt.createThread({ projectId: 'p1', title: 'Other', personaIds: [r.b.id] });
  arrange.post(r.rt, elsewhere.id, { kind: 'user', text: 'Unrelated question.' });
  await look(r.rt, Date.now() + 30 * MIN);
  assert.equal(r.prompts.length, 0, 'about, in another room');
  await look(r.rt, Date.now() + 61 * MIN);
  assert.equal(r.prompts.length, 1);
});

test('a message the person took back isn’t their word; with none left to read, the wait is held, not guessed', async () => {
  const r = room();
  const back = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Checking in.' });
  arrange.setItem(r.rt, r.t.id, back.id, { removed: true, at: r.at + MIN });
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.records()[0].outcome, 'answered', 'the taken-back message didn’t count as them coming back');
  const none = room();
  arrange.setItem(none.rt, none.t.id, none.asked.id, { removed: true });
  await look(none.rt, none.at + 2 * HOUR);
  assert.equal(none.prompts.length, 0);
  assert.match(none.records()[0].why, /person’s words weren’t found/);
});

test('a thread follows its conversation’s switch, and a hosted Postbox has none', () => {
  const r = room();
  const topic = arrange.putThread(r.rt, {
    id: 'th_topic',
    projectId: 'p1',
    title: 'T',
    kind: 'topic',
    parentId: r.t.id,
    members: [],
    queue: [],
    hops: 0,
    createdAt: Date.now(),
  });
  assert.throws(() => setStandIn(r.rt, topic.id, true), /follows its conversation’s stand-in/);
  r.rt.config.hosted = true;
  assert.throws(() => setStandIn(r.rt, r.t.id, true), /isn’t available on a hosted Postbox/);
  assert.equal(checkStandIn(r.rt, r.at + 2 * HOUR, { after: HOUR }).length, 0, 'and asks nothing there');
});

test('the stand-in’s own answer isn’t the person about: the next wait is still asked about half an hour on', async () => {
  const r = room();
  arrange.setItem(r.rt, r.t.id, r.asked.id, { at: r.at - 3 * HOUR });
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.records()[0].outcome, 'answered');
  r.another(r.beta, 'Which format?', r.at - 2 * HOUR);
  await look(r.rt, Date.now() + 30 * MIN);
  assert.equal(r.prompts.length, 2, 'its answer line, written as the person’s path writes it, didn’t count as theirs');
});

/** A room whose card has waited two hours, the person’s ask three. @param {any} [o] */
function aged(o) {
  const r = room(o);
  arrange.setItem(r.rt, r.t.id, r.card.id, { at: r.at - 2 * HOUR });
  arrange.setItem(r.rt, r.t.id, r.asked.id, { at: r.at - 3 * HOUR });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: r.card.id, text: 'Which store?' }, state: 'needs' });
  return r;
}

test('the away leaf, once read, keeps up as the person writes in another room', async () => {
  const r = aged();
  checkStandIn(r.rt, r.at - 90 * MIN, { after: HOUR });
  personAt(r.rt);
  const elsewhere = r.rt.createThread({ projectId: 'p1', title: 'Other', personaIds: [r.b.id] });
  arrange.post(r.rt, elsewhere.id, { kind: 'user', text: 'Unrelated.' });
  await look(r.rt, Date.now() + 30 * MIN);
  assert.equal(r.prompts.length, 0);
});

test('after a restart the away leaf is found again from every thread, another room’s word included', async () => {
  const r = aged();
  const elsewhere = r.rt.createThread({ projectId: 'p1', title: 'Other', personaIds: [r.b.id] });
  arrange.post(r.rt, elsewhere.id, { kind: 'user', text: 'Unrelated.' });
  await look(r.rt, Date.now() + 30 * MIN);
  assert.equal(r.prompts.length, 0);
});

/** A topic thread of the room. @param {any} r @param {string} id */
const topicOf = (r, id) =>
  arrange.putThread(r.rt, { id, projectId: 'p1', title: 'S', kind: 'topic', parentId: r.t.id, members: [], queue: [], hops: 0, createdAt: Date.now() });

test('a word of the person’s in a side thread since the card makes the card one they’ve seen', async () => {
  const r = room();
  arrange.setItem(r.rt, r.t.id, r.card.id, { at: r.at - 3 * HOUR });
  arrange.setItem(r.rt, r.t.id, r.asked.id, { at: r.at - 4 * HOUR });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: r.card.id, text: 'Which store?' }, state: 'needs' });
  const w = arrange.post(r.rt, topicOf(r, 'th_side').id, { kind: 'user', text: 'Later.' });
  arrange.setItem(r.rt, 'th_side', w.id, { at: r.at - 2 * HOUR });
  await look(r.rt, r.at + HOUR);
  assert.equal(r.prompts.length, 0);
});

test('the person writing in a side thread while the stand-in is asked drops its answer', async () => {
  /** @type {any} */
  let r;
  r = room({
    answer: () => {
      arrange.post(r.rt, topicOf(r, 'th_side2').id, { kind: 'user', text: 'Hold on.' });
      return { decision: 'answer', selected: ['b'], why: 'Speed.' };
    },
  });
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.records()[0].outcome, 'dropped');
  assert.equal(r.item().answered, undefined);
});
