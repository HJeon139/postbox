// When a temporary agent’s task is done (#1614, server/child-waits.mjs): not while something for it is still to come, and
// nothing it waits for holds it out of sight for ever.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { waitsFor } from '../../server/child-waits.mjs';
import { withQuota } from '../../server/harness-failure.mjs';
import { setup, sleep, start, until } from './child-room.mjs';

/** @param {any} r @param {string} who */
const sessionOf = (r, who) => /** @type {any} */ (Object.values(r.store.state.sessions).find((/** @type {any} */ s) => s.handle === who));
const childSession = (/** @type {any} */ r) => sessionOf(r, r.child().handle);
const turnsOf = (/** @type {any} */ r, /** @type {string} */ who) => r.turns.filter((/** @type {any} */ x) => x.who === who);
/** The child has ended its first turn, and is still here a moment later. */
async function waits(/** @type {any} */ r) {
  await until(() => turnsOf(r, 'child').length && r.child() && !r.rt.turns.has(childSession(r).id), 'its turn to end');
  await sleep(60);
  assert.ok(r.child(), 'it is still here');
}
const parentIdle = (/** @type {any} */ r) => until(() => !r.rt.turns.has(sessionOf(r, 'planner').id), 'its parent’s turn to end');
/** What its parent was told of its waiting, in its inbox. */
const told = (/** @type {any} */ r) =>
  r.rt.delivery.inbox(sessionOf(r, 'planner').id).filter((/** @type {any} */ e) => e.source === 'notice' && /waits for/.test(e.text ?? ''));

test('one that asked a teammate gets the answer, goes on, and then is done', async () => {
  const r = setup();
  let answer = () => {};
  r.play.critic.push(async (c) => {
    await new Promise((done) => {
      answer = () => done(undefined);
    });
    c.text('Use tabs.');
  });
  r.play.child.push(
    async (c) => c.text('@critic tabs or spaces?'),
    async (c) => c.text('Used tabs.'),
  );
  start(r);
  await until(() => turnsOf(r, 'critic').length, 'the question');
  await waits(r);
  assert.equal(told(r).length, 0, 'a teammate at work is nothing to tell');
  answer();
  await r.gone();
  assert.match(JSON.stringify(turnsOf(r, 'child')[1].m), /Use tabs/);
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /Used tabs/);
});

test('a teammate the person stops, or that leaves, owes no answer', async () => {
  const r = setup();
  r.play.critic.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  r.play.child.push(async (c) => c.text('@critic tabs or spaces?'));
  start(r);
  await until(() => turnsOf(r, 'critic').length, 'the question');
  await waits(r);
  r.rt.stop(sessionOf(r, 'critic').id, { by: 'you' });
  await r.gone();

  const l = setup();
  l.play.critic.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  l.play.child.push(async (c) => c.text('@critic tabs or spaces?'));
  start(l);
  await waits(l);
  l.rt.deleteSession(sessionOf(l, 'critic').id);
  await l.gone();
});

test('one whose teammate can’t answer still waits, and its parent hears why once, without being woken', async () => {
  for (const [error, why] of /** @type {const} */ ([
    [withQuota(new Error('Out of quota.'), { until: Date.now() + 3_600_000 }), /out of quota until/],
    [new Error('It broke.'), /its last turn failed/],
  ])) {
    const r = setup();
    r.play.critic.push(async () => {
      throw error;
    });
    r.play.child.push(async (c) => c.text('@critic tabs or spaces?'));
    start(r);
    await until(() => turnsOf(r, 'critic').length, 'the question');
    await waits(r);
    await until(() => told(r).length === 1, 'its parent to be told');
    assert.match(told(r)[0].text, why);
    assert.equal(turnsOf(r, 'planner').length, 1, 'and not woken');
    r.rt.sessions.update(sessionOf(r, 'critic').id, { currentStep: 'x' });
    await sleep(30);
    assert.equal(told(r).length, 1);
    // The way out its parent was given.
    r.play.planner.push(async (c) => {
      assert.equal(c.tools.stop_agent({ name: r.child().handle }).ok, true);
      c.text('Ended it.');
    });
    r.rt.sendMessage(r.t.id, { text: '@planner go on without it' });
    await r.gone();
  }
});

test('a mention of its parent is its result, so it doesn’t wait for an answer', async () => {
  const r = setup();
  r.play.child.push(async (c) => c.text('@planner done. Should I also fix b.txt?'));
  start(r);
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /If it asks you something, take in its work, then start another agent with the answer/);
  assert.equal(turnsOf(r, 'child').length, 1);
});

test('one that set itself a wake runs it first, and canceling it ends the wait', async () => {
  const r = setup();
  r.play.child.push(async (c) => {
    assert.equal(c.tools.schedule_wake({ inSeconds: 3600, note: 'Look again' }).ok, true);
    c.text('I’ll look again.');
  });
  start(r);
  await waits(r);
  assert.match(told(r)[0].text, /a wake it set/);
  const [sc] = Object.values(r.store.state.schedules);
  r.rt.cancelSchedule(/** @type {any} */ (sc).id);
  await r.gone();
});

test('one with a card open for the person waits for them, and closes when the card does', async () => {
  const r = setup();
  const options = ['Red', 'Blue'].map((label) => ({ id: label.toLowerCase(), label }));
  r.play.child.push(async (c) => {
    const shown = c.tools.show_block({ block: { id: 'color', type: 'choice', version: 1, fallback: 'Pick a color', title: 'Pick a color', options } });
    assert.equal(shown.ok, true, JSON.stringify(shown));
    c.text('Which one?');
  });
  start(r);
  await waits(r);
  assert.match(told(r)[0].text, /the person: .*color/);
  r.rt.sessions.update(childSession(r).id, { needs: null });
  await r.gone();
});

test('one out of quota goes on at the reset; with no reset time, it failed', async () => {
  const r = setup();
  r.play.child.push(
    async () => {
      await parentIdle(r); // its turn ending well would say the quota they share is back
      throw withQuota(new Error('Out of quota.'), { until: Date.now() + 400 });
    },
    async (c) => c.text('Finished it.'),
  );
  start(r);
  await waits(r);
  assert.match(told(r)[0].text, /its quota, out of quota until/);
  await r.gone();
  await until(() => r.results().length === 1, 'the result');
  assert.match(r.results()[0], /Finished it/);

  const f = setup();
  f.play.child.push(async () => {
    await parentIdle(f);
    throw withQuota(new Error('Out of quota.'), { until: null });
  });
  start(f);
  await f.gone();
  assert.equal(f.line().state, 'failed');
});

test('what it looks at is what came since the child did, however long the room', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  const old = Array.from({ length: 50_000 }, (_, i) => ({
    id: `en_${i}`,
    sessionId: critic.id,
    threadId: r.t.id,
    source: 'mention',
    from: 'planner',
    text: 'x',
    at: i,
    state: 'delivered',
    takenBy: 'turn_0',
  }));
  let reads = 0;
  const counted = (/** @type {any[]} */ came) =>
    new Proxy([...old, ...came], {
      get(list, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++;
        return Reflect.get(list, key, list);
      },
    });
  let answer = () => {};
  r.play.critic.push(async (c) => {
    await new Promise((done) => {
      answer = () => done(undefined);
    });
    c.text('Tabs.');
  });
  r.play.child.push(async (c) => c.text('@critic tabs or spaces?'));
  start(r);
  await until(() => turnsOf(r, 'critic').length, 'the question');
  await waits(r);
  const inbox = r.rt.delivery.inbox.bind(r.rt.delivery);
  // With its question there, and as one it never asked, whose inbox is read to where the child came.
  for (const [came, what] of /** @type {const} */ ([
    [inbox(critic.id), 'an answer from critic'],
    [[], undefined],
  ])) {
    reads = 0;
    r.rt.delivery.inbox = (/** @type {string} */ id) => (id === critic.id ? counted(came) : inbox(id));
    const waiting = waitsFor(r.rt, childSession(r), r.child());
    r.rt.delivery.inbox = inbox;
    assert.equal(waiting?.what, what);
    assert.ok(reads > 0 && reads < 60, `${reads} entries read`);
  }
  answer();
  await r.gone();
});

test('Stop from the page ends a child that waits, and through its parent, whose own turn is over, one at work', async () => {
  const r = setup();
  r.play.critic.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  r.play.child.push(async (c) => c.text('@critic tabs or spaces?'));
  start(r);
  await waits(r);
  assert.deepEqual(r.rt.requestStop(childSession(r).id), { stopped: true });
  await r.gone();
  assert.equal(r.line().state, 'stopped');
  await until(() => r.results().length === 1, 'its parent to hear');
  assert.match(r.results()[0], /The person stopped/);

  const p = setup();
  p.play.child.push((c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason))));
  start(p);
  await until(() => turnsOf(p, 'child').length && !p.rt.turns.has(sessionOf(p, 'planner').id), 'the child at work, its parent’s turn over');
  assert.deepEqual(p.rt.requestStop(sessionOf(p, 'planner').id), { stopped: true });
  await p.gone();
  await sleep(50);
  assert.equal(p.results().length, 0, 'the person stopped the parent itself, so nothing wakes it');
  assert.deepEqual(p.rt.requestStop(sessionOf(p, 'planner').id), { stopped: false }, 'with none left, there’s nothing to stop');
});
