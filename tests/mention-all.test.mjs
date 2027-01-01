// @all names every agent in the room (#2261; designs/rooms-at-scale.md, “@all: every agent in the room”): whoever
// writes it, each agent there is woken once, by the same entry its own name would make.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatMessage } from '../server/adapters/guide.mjs';
import * as arrange from './arrange.mjs';
import { alphaSays, NOTE, room, woken } from './mention-all-fixture.mjs';
import { plainTurn } from './plain-turn.mjs';
import { held, settle, setup, sleep } from './side-threads-fixture.mjs';
import { readOf } from './turn-parts.mjs';

test('the person’s @all wakes every agent in the room once, and the message keeps whom it went to', async () => {
  const f = room();
  const { item } = f.rt.sendMessage(f.t.id, { text: '@all the API changed, and @beta, @all, so did the docs' });
  await settle(f.rt);
  assert.deepEqual(woken(f).sort(), ['alpha', 'beta', 'gamma']);
  const kept = f.store.item(f.t.id, item.id);
  assert.deepEqual([kept.toAll, [...kept.to].sort()], [true, ['alpha', 'beta', 'gamma']]);
});

test('each agent’s turn says the message went to everyone, how to answer, and how to end without an answer', async () => {
  const f = room();
  const { item } = f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  for (const call of f.adapter.calls) assert.equal(NOTE.exec(readOf(call))?.[1], item.id, call.handle);
  assert.doesNotMatch(readOf(f.adapter.calls[0]).slice(readOf(f.adapter.calls[0]).search(NOTE)), /@/, 'a copy of the line wakes no one');
});

test('a message sent alone with Send now says so too, and a message to named agents never does', async () => {
  const f = room();
  f.rt.sendMessage(f.t.id, { text: '@all stop and read this', sendNow: true });
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 3);
  for (const call of f.adapter.calls) assert.match(formatMessage(call.message), NOTE);
  f.adapter.calls.length = 0;
  f.rt.sendMessage(f.t.id, { text: '@alpha @beta @gamma hello' });
  await settle(f.rt);
  assert.equal(f.adapter.calls.length, 3);
  for (const call of f.adapter.calls) assert.doesNotMatch(readOf(call), /went to every agent/);
});

test('an agent’s @all wakes the others and not itself; each is told, the first to wake included', async () => {
  const f = room();
  const said = await alphaSays(f, '@all which of you owns the parser?');
  for (const se of [f.beta, f.gamma]) {
    const [first, ...more] = f.turnsOf(se).filter((/** @type {any} */ c) => readOf(c).includes('owns the parser'));
    assert.match(readOf(first), NOTE);
    assert.equal(more.filter((/** @type {any} */ c) => NOTE.test(readOf(c))).length, 0, 'once');
  }
  const kept = f.store.item(f.t.id, said.id);
  assert.deepEqual([kept.toAll, kept.to], [true, ['beta', 'gamma']]);
});

test('a question by @all is answered: the answers go back to the agent that asked', async () => {
  const f = room();
  f.adapter.unscripted = (/** @type {any} */ se, /** @type {any} */ message) => plainTurn(f.rt, se.id, message, `Nothing from ${se.handle}.`);
  await alphaSays(f, '@all any objections?');
  assert.ok(
    f.turnsOf(f.alpha).some((/** @type {any} */ c) => /Nothing from (beta|gamma)/.test(readOf(c))),
    'alpha wakes with an answer',
  );
});

test('a busy agent gets an @all when its turn ends, once', async () => {
  const f = room();
  const busy = held();
  f.adapter.next.push(busy.step);
  f.rt.sendMessage(f.t.id, { text: '@beta the long job' });
  await sleep(5);
  f.rt.sendMessage(f.t.id, { text: '@all new plan' });
  await sleep(20);
  assert.deepEqual(woken(f), ['beta', 'alpha', 'gamma'], 'the rest start at once, and its turn isn’t cut short');
  assert.equal(arrange.waitingEntries(f.rt, f.beta.id).length, 1);
  busy.release();
  await settle(f.rt);
  assert.equal(f.turnsOf(f.beta).filter((/** @type {any} */ c) => /new plan/.test(readOf(c))).length, 1);
});

test('@all with the name of an agent that isn’t here brings that one in too', async () => {
  const f = room();
  f.rt.createPersona({ handle: 'delta' });
  f.rt.sendMessage(f.t.id, { text: '@all meet @delta' });
  await settle(f.rt);
  assert.deepEqual(woken(f).sort(), ['alpha', 'beta', 'delta', 'gamma']);
});

test('an agent in another room isn’t woken, nor one that joins afterwards', async () => {
  const f = setup();
  f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  f.rt.ensureSession(f.t.id, f.c.id);
  await settle(f.rt);
  assert.deepEqual(woken(f).sort(), ['alpha', 'beta']);
});

test('in a topic thread @all is the whole room, and the replies post there', async () => {
  const f = room();
  const root = await alphaSays(f, 'Here is the plan.');
  const { threadId } = f.rt.startTopic(f.t.id, root.id);
  f.adapter.calls.length = 0;
  f.rt.sendMessage(threadId, { text: '@all is this right?' });
  await settle(f.rt);
  assert.deepEqual(woken(f).sort(), ['alpha', 'beta', 'gamma']);
  assert.ok(f.adapter.calls.every((/** @type {any} */ c) => c.thread === threadId));
});

test('open_topic and bring_to_conversation wake the room with @all, marked with whom they reached', async () => {
  const f = room();
  const root = await alphaSays(f, 'Here is the plan.');
  f.adapter.calls.length = 0;
  const opened = f.rt.toolsFor(f.alpha.id).open_topic({ itemId: root.id, message: '@all review this' });
  await settle(f.rt);
  assert.deepEqual([...new Set(woken(f))].filter((h) => h !== 'alpha').sort(), ['beta', 'gamma']);
  const first = f.store.item(opened.threadId, opened.itemId);
  assert.deepEqual([first.toAll, first.to], [true, ['beta', 'gamma']]);
  f.adapter.calls.length = 0;
  f.adapter.next.push(async (/** @type {any} */ c) => {
    c.tools.bring_to_conversation({ text: '@all the plan stands' });
    c.text('Posted.');
  });
  f.rt.sendMessage(opened.threadId, { text: '@beta post the outcome' });
  await settle(f.rt);
  const shared = f.items().find((/** @type {any} */ x) => x.kind === 'shared');
  assert.deepEqual([shared.toAll, shared.to], [true, ['alpha', 'gamma']]);
  for (const se of [f.alpha, f.gamma]) assert.ok(f.turnsOf(se).some((/** @type {any} */ c) => /the plan stands/.test(readOf(c)) && NOTE.test(readOf(c))));
});

test('a repeated open_topic with @all posts once, though an agent joined in between', async () => {
  const f = setup();
  const root = await alphaSays({ ...f, items: () => f.store.items(f.t.id) }, 'Here is the plan.');
  const { threadId } = f.rt.startTopic(f.t.id, root.id);
  const open = () => f.rt.toolsFor(f.alpha.id).open_topic({ itemId: root.id, message: '@all review this' });
  assert.equal(open().posted, true);
  f.rt.ensureSession(f.t.id, f.c.id);
  assert.equal(open().posted, false);
  assert.equal(f.store.items(threadId).filter((x) => x.text === '@all review this').length, 1);
  await settle(f.rt);
});

test('@all in code, in a quote, in a copied line, in an address or in a longer word wakes no one', async () => {
  for (const text of ['`@all` is new', '```\n@all\n```', '> @all stop', 'write to team@all.example', '@allison and @all-hands']) {
    const f = room();
    await alphaSays(f, text);
    assert.deepEqual(woken(f), ['alpha'], text);
  }
  const f = room();
  const asked = await alphaSays(f, '@all which of you owns the parser?');
  f.adapter.calls.length = 0;
  await alphaSays(f, `[${asked.id}] @alpha: @all which of you owns the parser?`);
  assert.deepEqual(woken(f), ['alpha'], 'a copied line');
});

test('a retired agent isn’t covered, and a new agent with its handle isn’t pulled in', async () => {
  const f = room();
  f.rt.updatePersona(f.b.id, { retired: true });
  f.rt.createPersona({ handle: 'beta' });
  const { item } = f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  assert.deepEqual(woken(f).sort(), ['alpha', 'gamma']);
  assert.deepEqual([...f.store.item(f.t.id, item.id).to].sort(), ['alpha', 'gamma']);
  assert.equal(arrange.sessionsIn(f.rt, f.t.id).length, 3, 'no one joined');
});

test('one agent whose backend is gone doesn’t keep the rest from hearing: its turn fails with the reason', async () => {
  const f = room();
  f.store.emit('persona', { ...f.store.state.personas[f.b.id], backend: 'antigravity' });
  f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  assert.deepEqual(woken(f).sort(), ['alpha', 'gamma']);
  const failed = f.items().find((/** @type {any} */ x) => x.handle === 'beta');
  assert.equal(failed?.status, 'failed');
  assert.match(failed.error, /@beta/);
  assert.throws(() => f.rt.sendMessage(f.t.id, { text: '@all and @beta' }), { status: 422 }, 'named, it refuses as before');
});

test('an agent already called all keeps its name: @all is that agent, and the room’s facts don’t offer more', async () => {
  const f = room();
  f.store.emit('persona', { ...f.store.state.personas[f.b.id], handle: 'all' });
  f.store.emit('session', { ...f.store.state.sessions[f.beta.id], handle: 'all' });
  const { item } = f.rt.sendMessage(f.t.id, { text: '@all hello' });
  await settle(f.rt);
  assert.deepEqual(woken(f), ['all']);
  assert.equal(f.store.item(f.t.id, item.id).toAll, undefined);
});

test('in a room of no agents @all is refused as a message to no one', () => {
  const f = setup();
  const empty = f.rt.createThread({ projectId: 'p1', title: 'Empty', personaIds: [] });
  assert.throws(() => f.rt.sendMessage(empty.id, { text: '@all hello' }), { status: 409 });
});
