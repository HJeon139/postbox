// What an agent leaves unread, where another part of its leaving already tells of it (#2553, #2545): each is told once, and a
// Stop wakes no one, even one that comes while the agent is already closing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { removeChild } from '../../server/child-close.mjs';
import { childSession, sessionOf, setup, sleep, start, turnsOf, until } from './child-room.mjs';

/** A child’s turn that works until it’s stopped. @param {any} c */
const works = (c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason)));

/** @planner’s child at work, and @planner idle. @param {any} r */
async function childAtWork(r) {
  r.play.child.push(works);
  start(r);
  await until(() => turnsOf(r, 'child').length && !r.rt.turns.has(sessionOf(r, 'planner').id), 'the child at work');
  return childSession(r);
}

/** A review by one agent that requires @critic alone, asked already. @param {any} r @param {any} author  its session */
function reviewBy(r, author) {
  const critic = sessionOf(r, 'critic');
  return r.rt.threads.addItem(r.t.id, {
    kind: 'block',
    sessionId: author.id,
    personaId: author.personaId,
    handle: author.handle,
    revision: 1,
    required: [{ who: critic.personaId, handle: 'critic' }],
    asked: { [critic.personaId]: 'waits' },
    block: { id: 'plan', type: 'review', version: 1, content: 'The plan.' },
  });
}

const lines = (/** @type {any} */ r) => r.store.items(r.t.id).filter((/** @type {any} */ i) => i.variant === 'child-gone');
const heard = (/** @type {any} */ r) => turnsOf(r, 'planner').map((/** @type {any} */ x) => JSON.stringify([x.m, x.c.session?.context]));

test('a Stop of the starter while its child already closes: what the child left unread waits for its next turn', async () => {
  const r = setup();
  const se = await childAtWork(r);
  r.rt.delivery.send(
    { sessionId: se.id, threadId: se.threadId, source: 'result', text: 'The work is on postbox/quiet-heron.', from: 'quiet-heron' },
    { wake: false },
  );
  removeChild(r.rt, se.id);
  r.rt.requestStop(sessionOf(r, 'planner').id);
  await r.gone();
  await sleep(40);
  assert.ok(!heard(r).some((m) => m.includes('postbox/quiet-heron')), 'no turn starts for it');
  assert.match(JSON.stringify(sessionOf(r, 'planner').context), /postbox\/quiet-heron/);
});

test('the last required reviewer removed with its ask unread: the author hears it left, and the person gets no line', async () => {
  const r = setup();
  const it = reviewBy(r, sessionOf(r, 'planner'));
  const event = { blockId: 'plan', revision: 1, action: 'rereview', from: 'planner' };
  const ask = { source: 'rereview', itemId: it.id, from: 'planner', message: { kind: 'event', event } };
  r.rt.delivery.send({ sessionId: sessionOf(r, 'critic').id, threadId: r.t.id, ...ask }, { wake: false });
  r.rt.deleteSession(sessionOf(r, 'critic').id, { keepConversation: true });
  await until(() => heard(r).some((m) => m.includes('"action":"left"')), 'the author to hear');
  await sleep(40);
  assert.equal(turnsOf(r, 'planner').length, 1);
  assert.deepEqual(lines(r), []);
});

test('a temporary author removed before it read that its reviewer left: its starter hears that once', async () => {
  const r = setup();
  const se = await childAtWork(r);
  reviewBy(r, se);
  r.rt.deleteSession(sessionOf(r, 'critic').id, { keepConversation: true });
  assert.deepEqual(
    r.rt.delivery.waiting(se.id).map((/** @type {any} */ e) => e.message?.event?.action),
    ['left'],
    'it waits for the author’s next turn',
  );
  removeChild(r.rt, se.id);
  await r.gone();
  await until(() => heard(r).some((m) => m.includes('nobody will review it')), 'the starter to hear');
  await sleep(40);
  assert.equal(heard(r).filter((m) => m.includes('nobody will review it')).length, 1);
  assert.ok(!heard(r).some((m) => m.includes('left on plan')), 'and not again as a message left unread');
});
