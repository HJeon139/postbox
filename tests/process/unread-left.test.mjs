// What waited unread for an agent that leaves (#2553): a temporary agent’s goes to the agent that started it, and a room
// member’s, with no one who started it, is one line for the person.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { removeChild } from '../../server/child-close.mjs';
import { READING } from '../../shared/limits.mjs';
import { childSession, sessionOf, setup, sleep, start, turnsOf, until } from './child-room.mjs';

/** A child’s turn that works until it’s stopped. @param {any} c */
const works = (c) => new Promise((_, no) => c.signal.addEventListener('abort', () => no(c.signal.reason)));

test('a result still unread when the person removes a temporary agent reaches the agent that started it', async () => {
  const r = setup();
  r.play.child.push(works);
  start(r);
  const se = await until(() => r.child() && childSession(r), 'the child');
  await until(() => r.rt.turns.has(se.id), 'its turn');
  // As a child of its own ends while it works: its result waits for the child’s next turn, which never comes.
  r.rt.delivery.send(
    { sessionId: se.id, threadId: se.threadId, source: 'result', text: 'The grandchild’s work is on postbox/quiet-heron.', from: 'quiet-heron' },
    { wake: false },
  );
  const ended = { kind: 'job-ended', text: 'The background job npm test ended with exit code 1.' };
  r.rt.delivery.send({ sessionId: se.id, threadId: se.threadId, source: 'check', text: 'Background job ended', message: ended }, { wake: false });
  r.rt.sessions.tell(se.id, 'quiet-heron left a branch behind.');
  // As its stopped turn gives back the task it took, which its starter knows and closeChild’s result answers.
  r.rt.delivery.send({ sessionId: se.id, threadId: se.threadId, source: 'task', text: 'Add a line to a.txt', from: 'planner' }, { wake: false });
  removeChild(r.rt, se.id);
  await r.gone();
  const heard = () => r.turns.filter((x) => x.who === 'planner').map((x) => JSON.stringify(x.m));
  await until(() => heard().some((m) => m.includes('postbox/quiet-heron')), 'the starter to hear the unread result');
  assert.ok(
    heard().some((m) => m.includes('quiet-heron left a branch behind')),
    'and the notice that waited for its next turn',
  );
  assert.ok(
    heard().some((m) => m.includes('npm test ended with exit code 1')),
    'and what a check said, not only its label',
  );
  assert.ok(!heard().some((m) => m.includes('(task')), 'its own task, which its turn gave back, isn’t quoted back to the one that gave it');
  assert.equal(
    r.store.items(r.t.id).filter((/** @type {any} */ i) => /left before it read/.test(i.text ?? '')).length,
    0,
    'its starter heard, so the person isn’t told',
  );
});

test('a room member removed with an unread result leaves one line for the person, and wakes no one', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  r.rt.delivery.send(
    { sessionId: critic.id, threadId: r.t.id, source: 'result', text: 'The review is on postbox/quiet-heron.', from: 'quiet-heron' },
    { wake: false },
  );
  r.rt.delivery.send({ sessionId: critic.id, threadId: r.t.id, source: 'notice', text: 'A notice that asks nothing.' }, { wake: false });
  r.rt.deleteSession(critic.id, { keepConversation: true });
  const lines = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.variant === 'child-gone');
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /@critic left before it read/);
  assert.match(lines[0].text, /quiet-heron/);
  assert.doesNotMatch(lines[0].text, /asks nothing/, 'a notice goes quietly');
  await sleep(30);
  assert.equal(r.turns.length, 0, 'no agent is woken for it');
  assert.equal(sessionOf(r, 'planner').needs ?? null, null, 'and nobody is asked for anything');
});

test('the person’s Stop wakes no one for a result its child left unread: its starter reads it at its next turn', async () => {
  const r = setup();
  r.play.child.push(works);
  start(r);
  const planner = sessionOf(r, 'planner');
  await until(() => turnsOf(r, 'child').length && !r.rt.turns.has(planner.id), 'the child at work');
  const se = childSession(r);
  r.rt.delivery.send(
    { sessionId: se.id, threadId: se.threadId, source: 'result', text: 'The grandchild’s work is on postbox/quiet-heron.', from: 'quiet-heron' },
    { wake: false },
  );
  r.rt.requestStop(planner.id);
  await r.gone();
  await sleep(40);
  assert.equal(turnsOf(r, 'planner').length, 1, 'the Stop wakes no one');
  r.rt.sendMessage(r.t.id, { text: '@planner what’s pending?' });
  const next = await until(() => turnsOf(r, 'planner')[1], 'its next turn');
  assert.match(JSON.stringify([next.m, next.c.session?.context ?? next.m.context]), /postbox\/quiet-heron/);
});

test('a room member removed before it read the person’s answer and a review from one who left names both', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  const ask = r.rt.threads.addItem(r.t.id, { kind: 'block', sessionId: critic.id, block: { id: 'which-tabs', type: 'choice', version: 1 } });
  const plan = r.rt.threads.addItem(r.t.id, { kind: 'block', sessionId: critic.id, block: { id: 'plan', type: 'review', version: 1 } });
  const answer = { blockId: 'which-tabs', action: 'choose', values: { selected: ['spaces'] } };
  r.rt.delivery.send(
    { sessionId: critic.id, threadId: r.t.id, source: 'answer', itemId: ask.id, from: 'you', message: { kind: 'event', event: answer, blockItemId: ask.id } },
    { wake: false },
  );
  // From a reviewer that has left: nobody is told of it as critic goes, so it isn’t settled.
  const review = (/** @type {string} */ from) => ({
    sessionId: critic.id,
    threadId: r.t.id,
    source: 'review',
    itemId: plan.id,
    from,
    message: { kind: 'event', event: { blockId: 'plan', revision: 1, action: 'review', from, values: { verdict: 'request_changes' } } },
  });
  r.rt.delivery.send(review('lucky-cove'), { wake: false });
  // From one still here, which hears as critic goes that its review went unheard.
  r.rt.delivery.send(review('planner'), { wake: false });
  r.rt.deleteSession(critic.id, { keepConversation: true });
  const lines = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.variant === 'child-gone');
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /2 messages/);
  assert.match(lines[0].text, /the person \(answer.*spaces/);
  assert.match(lines[0].text, /@lucky-cove \(review.*review on plan.*request_changes/);
  assert.doesNotMatch(lines[0].text, /@planner/, 'one whose sender is still here tells it instead');
  assert.match(JSON.stringify(sessionOf(r, 'planner').context ?? []), /@critic was removed before it heard your review of plan/);
  assert.doesNotMatch(lines[0].text, /“”/, 'each quotes what it said');
  await sleep(30);
  assert.equal(r.turns.length, 0, 'no agent is woken for it');
});

test('a room member removed before it read the person’s late answers names each question and what they chose', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  /** As an answer that came after its question’s wait ended (ask-question.mjs, lateAnswer). @param {string} id @param {string | null} answer */
  const late = (id, answer) => {
    const ask = r.rt.threads.addItem(r.t.id, { kind: 'block', sessionId: critic.id, block: { id, type: 'choice', version: 1 } });
    const event = { blockId: id, action: answer ? 'choose' : 'dismiss', values: {}, question: { text: `Which ${id}?`, answer } };
    const message = { kind: 'event', event, blockItemId: ask.id };
    r.rt.delivery.send({ sessionId: critic.id, threadId: r.t.id, source: 'answer', itemId: ask.id, from: 'you', message }, { wake: false });
  };
  late('color', 'Teal');
  late('size', null);
  r.rt.deleteSession(critic.id, { keepConversation: true });
  const lines = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.variant === 'child-gone');
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /Which color\?: Teal/);
  assert.match(lines[0].text, /Which size\?: dismissed/);
  assert.doesNotMatch(lines[0].text, /object Object/);
});

test('a room member removed before it read the person’s message names nothing: the message is in the room already', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  const item = r.rt.threads.addItem(r.t.id, { kind: 'user', text: '@critic about to go', to: ['critic'] });
  r.rt.delivery.send({ sessionId: critic.id, threadId: r.t.id, source: 'person', itemId: item.id, from: 'you' }, { wake: false });
  r.rt.deleteSession(critic.id, { keepConversation: true });
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => /about to go/.test(i.text ?? '')).length, 1);
  assert.equal(r.store.items(r.t.id).filter((/** @type {any} */ i) => i.variant === 'child-gone').length, 0);
});

test('a mention a removed member never read: one from an agent still here tells its sender, one from an agent that left is named', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  const mention = (/** @type {string} */ from, /** @type {string} */ text) => {
    const item = r.rt.threads.addItem(r.t.id, { kind: 'agent', handle: from, text, status: 'done' });
    r.rt.delivery.send({ sessionId: critic.id, threadId: r.t.id, source: 'mention', itemId: item.id, from }, { wake: false });
  };
  mention('planner', '@critic is the plan sound?');
  mention('lucky-cove', '@critic is the cove safe?');
  r.rt.deleteSession(critic.id, { keepConversation: true });
  const lines = r.store.items(r.t.id).filter((/** @type {any} */ i) => i.variant === 'child-gone');
  assert.equal(lines.length, 1);
  assert.match(lines[0].text, /left before it read a message waiting for it: @lucky-cove .*is the cove safe/);
  assert.doesNotMatch(lines[0].text, /plan sound/, 'its sender is told instead');
  assert.match(JSON.stringify(sessionOf(r, 'planner').context ?? []), /was removed before it answered your message \(“@critic is the plan sound/);
});

for (const [size, words] of /** @type {[string, number][]} */ ([
  ['short', 5],
  ['long', 6000],
]))
  test(`a ${size} result passed on keeps its branch, its command and the names of its files`, async () => {
    const r = setup();
    r.play.child.push(async (c) => {
      await c.tools.start_agent({ task: 'Go deeper' });
      await works(c);
    });
    r.play.child.push(async (c) => {
      writeFileSync(join(c.persona.folder, 'test_the_thing_now.py'), 'x\n');
      c.text('word '.repeat(words));
    });
    start(r);
    const kids = () => Object.values(r.store.state.sessions).filter((/** @type {any} */ s) => r.store.state.personas[s.personaId]?.child);
    const result = () =>
      kids()
        .flatMap((/** @type {any} */ s) => r.rt.delivery.waiting(s.id))
        .find((/** @type {any} */ e) => e.source === 'result');
    const { text, sessionId } = await until(result, 'the grandchild’s result to wait');
    removeChild(r.rt, sessionId);
    const planner = sessionOf(r, 'planner').id;
    const passed = await until(() => r.rt.delivery.inbox(planner).find((/** @type {any} */ e) => e.source === 'check'), 'its starter’s entry');
    const work = text.slice(text.indexOf('Its changes are committed on the branch'));
    assert.match(work, /test_the_thing_now\.py/);
    assert.ok(passed.text.includes(work), 'its branch, files and commands, as they were');
    assert.ok(passed.text.length < READING.mention, 'and a turn gives the entry whole');
    await r.gone();
  });

/** @planner’s child, idle, and that one’s own child at work, holding a result it hasn’t read. @param {any} r */
async function twoLevels(r) {
  r.play.child.push(async (/** @type {any} */ c) => {
    await c.tools.start_agent({ task: 'Go deeper' });
    c.text('Waiting.');
  });
  r.play.child.push(works);
  start(r);
  const kids = () => Object.values(r.store.state.sessions).filter((/** @type {any} */ s) => r.store.state.personas[s.personaId]?.child);
  const level = (/** @type {any} */ s) => r.store.state.personas[s.personaId].child.level;
  await until(() => turnsOf(r, 'child').length === 2 && kids().length === 2, 'both at work');
  const [middle, deepest] = /** @type {any[]} */ (kids()).sort((a, b) => level(a) - level(b));
  await until(() => !r.rt.turns.has(middle.id) && !r.rt.turns.has(sessionOf(r, 'planner').id), 'those above it idle');
  r.rt.delivery.send(
    { sessionId: deepest.id, threadId: deepest.threadId, source: 'result', text: 'The work is on postbox/quiet-heron.', from: 'quiet-heron' },
    { wake: false },
  );
  return { middle, deepest, left: () => until(() => !kids().length, 'both to leave') };
}
const personLines = (/** @type {any} */ r) =>
  Object.keys(r.store.state.threads).flatMap((id) => r.store.items(id).filter((/** @type {any} */ i) => i.variant === 'child-gone'));

test('a result unread by an agent whose starter is leaving too reaches the agent above, which reads who left', async () => {
  const r = setup();
  const { middle, deepest, left } = await twoLevels(r);
  r.rt.sessions.tell(deepest.id, 'quiet-heron left a branch behind.');
  removeChild(r.rt, middle.id);
  await left();
  const entry = r.rt.delivery.inbox(sessionOf(r, 'planner').id).find((/** @type {any} */ e) => e.source === 'check');
  assert.ok(entry, 'the agent above hears');
  assert.match(
    entry.text,
    new RegExp(`^${deepest.handle}, which ${middle.handle} started, left before it read a message waiting for it\\. ${middle.handle} has left too`),
  );
  assert.match(entry.text, /postbox\/quiet-heron/);
  assert.match(entry.text, /quiet-heron left a branch behind/, 'and the notice that waited');
  assert.equal(entry.threadId, r.t.id, 'where it hears of the one it started');
  assert.deepEqual(personLines(r), [], 'so the person isn’t told');
});

test('the person’s Stop of the agent at the top wakes no one for what the deepest one left unread', async () => {
  const r = setup();
  const { left } = await twoLevels(r);
  r.rt.requestStop(sessionOf(r, 'planner').id);
  await left();
  await sleep(40);
  assert.equal(turnsOf(r, 'planner').length, 1);
  assert.match(JSON.stringify(sessionOf(r, 'planner').context), /postbox\/quiet-heron/);
  assert.deepEqual(personLines(r), []);
});

test('the person’s line leaves out checks and commands, and quotes nothing for a message with no words', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  const send = (/** @type {any} */ e) => r.rt.delivery.send({ sessionId: critic.id, threadId: r.t.id, ...e }, { wake: false });
  const command = r.rt.threads.addItem(r.t.id, { kind: 'user', text: '/review', to: ['critic'] });
  const app = r.rt.threads.addItem(r.t.id, { kind: 'block', sessionId: critic.id, block: { id: 'plan', type: 'app', version: 1 } });
  send({ source: 'check', text: '2 problems in your last reply', message: { kind: 'lint', problems: [] } });
  send({ source: 'command', itemId: command.id, from: 'you', message: { kind: 'user', text: '/review', slash: true } });
  send({ source: 'event', itemId: app.id, from: 'you' });
  send({ source: 'check', text: 'quiet-heron, which you started, left before it read a message.', about: { left: 'quiet-heron' } });
  r.rt.deleteSession(critic.id, { keepConversation: true });
  assert.deepEqual(
    personLines(r).map((i) => i.text),
    [
      `@critic left before it read 2 messages waiting for it: the person (event, ${app.id}); Postbox (check): “quiet-heron, which you started, left before it read a message.”`,
    ],
  );
});

test('a room member removed with only a check of its work waiting leaves no line', async () => {
  const r = setup();
  const critic = sessionOf(r, 'critic');
  r.rt.delivery.send({ sessionId: critic.id, threadId: r.t.id, source: 'check', text: '2 problems in your last reply' }, { wake: false });
  r.rt.deleteSession(critic.id, { keepConversation: true });
  assert.deepEqual(personLines(r), []);
});

test('what an agent was passed, and never read itself, is named for the person when it’s removed', async () => {
  const r = setup();
  const planner = sessionOf(r, 'planner');
  start(r);
  r.play.child.push(works);
  await until(() => turnsOf(r, 'child').length && !r.rt.turns.has(planner.id), 'the child at work');
  const se = childSession(r);
  r.play.planner.push(works); // busy, so what it’s passed waits
  r.rt.sendMessage(r.t.id, { text: '@planner go on' });
  await until(() => r.rt.turns.has(planner.id), 'its starter at work');
  r.rt.delivery.send(
    { sessionId: se.id, threadId: se.threadId, source: 'result', text: 'It is on postbox/quiet-heron.', from: 'quiet-heron' },
    { wake: false },
  );
  removeChild(r.rt, se.id);
  await r.gone();
  r.rt.deleteSession(planner.id, { keepConversation: true });
  assert.match(personLines(r)[0]?.text ?? '', /@planner left before it read .*Postbox \(check\): “.*, which you started, left before it read a message/);
});
