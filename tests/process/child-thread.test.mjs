// Where a temporary agent works (#1614, server/children.mjs): in the thread of the message its parent started it from, so
// the conversation shows the parent’s message and the rest is a click away (the owner, 16 December 2026).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sessionOf, setup, start, turnsOf, until } from './child-room.mjs';

/** @param {any} r */
const room = (r) => r.store.items(r.t.id);
const threads = (/** @type {any} */ r) => /** @type {any[]} */ (Object.values(r.store.state.threads)).filter((t) => t.kind === 'topic');

test('children started from one message work in its thread, and the conversation shows that message alone', async () => {
  const r = setup();
  r.play.planner.push(async (c) => {
    c.text('I’ll hand these out.');
    for (const task of ['Write alpha', 'Write beta']) assert.equal((await c.tools.start_agent({ task })).ok, true);
    c.text(' Both are at work.');
  });
  r.play.child.push(
    async (c) => c.text('Alpha is written.'),
    async (c) => c.text('Beta is written.'),
  );
  r.rt.sendMessage(r.t.id, { text: '@planner go' });
  await until(() => r.results().length === 2 && !r.child(), 'both results');
  const [thread, ...others] = threads(r);
  assert.equal(others.length, 0, 'one thread');
  const post = room(r).find((/** @type {any} */ i) => i.id === thread.rootItemId);
  assert.equal(post.handle, 'planner');
  assert.equal(post.text, 'I’ll hand these out. Both are at work.', 'its words before and after are one message');
  assert.equal(thread.title, 'I’ll hand these out.');
  const said = r.store.items(thread.id).map((/** @type {any} */ i) => `${i.variant ?? i.handle}: ${i.text}`);
  for (const text of ['child: Write alpha', 'child: Write beta', 'planner: Write alpha', 'planner: Write beta'])
    assert.ok(said.includes(text), `${text} in ${said.join(' | ')}`);
  assert.ok(said.some((/** @type {string} */ x) => x.endsWith('Alpha is written.')) && said.some((/** @type {string} */ x) => x.endsWith('Beta is written.')));
  assert.ok(!room(r).some((/** @type {any} */ i) => i.variant === 'child' || /is written/.test(i.text ?? '')), 'none of it in the conversation');
});

test('started before its parent has said a word, it has the message those words go to', async () => {
  const r = setup();
  start(r, 'Write alpha');
  await r.gone();
  const [thread] = threads(r);
  assert.equal(room(r).find((/** @type {any} */ i) => i.id === thread.rootItemId).text, 'On it.');
  assert.equal(thread.title, 'Write alpha', 'named after the task, as the message had no words');
});

test('a parent that speaks in a thread has its children there, a child’s own too', async () => {
  const r = setup();
  r.play.child.push(async (c) => {
    c.text('I’ll split this.');
    await c.tools.start_agent({ task: 'Half of it' });
  });
  start(r, 'All of it');
  await until(() => r.results().length === 1, 'the result');
  assert.equal(threads(r).length, 1);
  assert.equal(r.store.items(threads(r)[0].id).filter((/** @type {any} */ i) => i.variant === 'child').length, 2);
});

test('it is given its task, and not what its sibling or the room said before it', async () => {
  const r = setup();
  let go = () => {};
  r.play.planner.push(async (c) => {
    c.text('First one.');
    await c.tools.start_agent({ task: 'Write alpha' });
    await new Promise((done) => {
      go = () => done(undefined);
    });
    await c.tools.start_agent({ task: 'Write beta' });
  });
  r.play.child.push(async (c) => c.text('Alpha is a secret word.'));
  r.rt.sendMessage(r.t.id, { text: '@planner go, and mind the gap' });
  await until(() => turnsOf(r, 'child').length === 1 && !r.child(), 'the first to finish');
  go();
  const second = await until(() => turnsOf(r, 'child')[1], 'the second’s turn');
  const given = JSON.stringify(second.m);
  assert.match(given, /Write beta/);
  assert.doesNotMatch(given, /secret word|Write alpha|mind the gap/, 'nothing of theirs but the thread’s name');
});

test('once they have left, what the person says in the thread goes to the agent that started them', async () => {
  const r = setup();
  start(r);
  await r.gone();
  await until(() => r.results().length === 1 && !r.rt.turns.has(sessionOf(r, 'planner').id), 'the result read');
  const before = turnsOf(r, 'planner').length;
  r.rt.sendMessage(threads(r)[0].id, { text: 'Why that way?' });
  const asked = await until(() => turnsOf(r, 'planner')[before], 'its answer');
  assert.match(JSON.stringify(asked.m), /Why that way/);
});
