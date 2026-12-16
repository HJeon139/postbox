// Agents’ reactions: an agent reacts to any message, block or app in its conversation, its own included, with
// Postbox’s react tool. Each reactor has their own reaction; the agent whose message it is hears an agent’s at its next
// turn, and no one else does; none wakes anyone.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reactTool } from '../server/reactions.mjs';
import { TOOL_DEFS } from '../shared/mcp-tools.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup } from './side-threads-fixture.mjs';
import { readOf } from './turn-parts.mjs';

/** A room where alpha has replied to the person once, and the reply. */
async function replied() {
  const f = setup();
  f.adapter.next.push(async (c) => c.text('The parser drops entries whose year sits in a note field.'));
  f.rt.sendMessage(f.t.id, { text: '@alpha why is the list short?' });
  await settle(f.rt);
  const reply = f.store.items(f.t.id).find((x) => x.kind === 'agent');
  const question = f.store.items(f.t.id).find((x) => x.kind === 'user');
  const alpha = arrange.agentIn(f.rt, f.t.id, 'alpha');
  const beta = arrange.agentIn(f.rt, f.t.id, 'beta');
  return { ...f, reply, question, alpha, beta };
}
/** What each agent’s next turn starts with. */
async function nextTurns(f, text) {
  const before = f.adapter.calls.length;
  f.rt.sendMessage(f.t.id, { text });
  await settle(f.rt);
  return Object.fromEntries(f.adapter.calls.slice(before).map((c) => [c.handle, readOf(c)]));
}

test('agents react with the react tool, which every agent has, to any message: the person’s, another agent’s, its own', async () => {
  const f = await replied();
  const def = TOOL_DEFS.find((t) => t.name === 'react');
  assert.deepEqual(def?.inputSchema.required, ['id', 'emoji']);
  assert.match(reactTool(f.rt.threads, f.beta, { id: f.question.id, emoji: '👍' }).message, /You reacted 👍 to the person’s message/);
  assert.match(reactTool(f.rt.threads, f.beta, { id: f.reply.id, emoji: '🚩' }).message, /You reacted 🚩 to alpha’s message/);
  assert.match(reactTool(f.rt.threads, f.alpha, { id: f.reply.id, emoji: '✅' }).message, /You reacted ✅ to your own message/);
  assert.deepEqual(
    f.store.item(f.t.id, f.reply.id).reactions.map((r) => [r.emoji, r.handle]),
    [
      ['🚩', 'beta'],
      ['✅', 'alpha'],
    ],
  );
  assert.equal(reactTool(f.rt.threads, f.beta, { id: f.reply.id, emoji: '🎉' }).ok, false);
  assert.match(reactTool(f.rt.threads, f.beta, { id: 'it_nowhere', emoji: '👍' }).message, /no item/);
  assert.equal(arrange.liveTurns(f.rt), 0, 'a reaction wakes no one');
});

test('each reactor has their own: the person taking back their 👍 leaves an agent’s, and an agent’s again takes back only its own', async () => {
  const f = await replied();
  f.rt.act(f.t.id, f.reply.id, '@react', { emoji: '👍' });
  reactTool(f.rt.threads, f.beta, { id: f.reply.id, emoji: '👍' });
  assert.equal(f.store.item(f.t.id, f.reply.id).reactions.length, 2);
  f.rt.act(f.t.id, f.reply.id, '@react', { emoji: '👍' });
  assert.deepEqual(
    f.store.item(f.t.id, f.reply.id).reactions.map((r) => r.handle),
    ['beta'],
  );
  assert.match(reactTool(f.rt.threads, f.beta, { id: f.reply.id, emoji: '👍' }).message, /took back your 👍/);
  assert.deepEqual(f.store.item(f.t.id, f.reply.id).reactions, []);
});

test('the agent whose message it is hears an agent’s reaction at its next turn, once; the reactor and others don’t', async () => {
  const f = await replied();
  reactTool(f.rt.threads, f.beta, { id: f.reply.id, emoji: '👎' });
  const turns = await nextTurns(f, '@alpha @beta what next?');
  assert.match(turns.alpha, /@beta reacted 👎 to your message at \d\d:\d\d: “The parser drops entries/);
  assert.doesNotMatch(turns.beta, /reacted/);
  const again = await nextTurns(f, '@alpha and now?');
  assert.doesNotMatch(again.alpha, /reacted/);
  // An agent’s reaction to its own message tells no one.
  reactTool(f.rt.threads, f.alpha, { id: f.reply.id, emoji: '✅' });
  const own = await nextTurns(f, '@alpha @beta anything?');
  assert.doesNotMatch(`${own.alpha}\n${own.beta}`, /reacted/);
});

test('read_conversation gives each item’s id, which react takes', async () => {
  const f = await replied();
  const read = f.rt.toolsFor(f.beta.id).read_conversation({}).message;
  const id = /\[(it_\w+)\] @alpha: The parser/.exec(read)?.[1];
  assert.equal(id, f.reply.id);
  assert.equal(reactTool(f.rt.threads, f.beta, { id, emoji: '❓' }).ok, true);
});

// #2384: an agent reacts and then writes “I reacted to @alpha’s message”, which wakes alpha. Its reply streams into the room
// with no call to refuse, so the answer to the reaction asks, once a turn, and what the agent then writes stands.
const ASKS =
  /^You reacted 👍 to alpha’s message\. Before you write a reply: do you mean to wake alpha\? @alpha in it does\. If you don’t, write alpha, without the @\.$/;

/** beta’s turn, which reacts as `play` says; what each of its calls answered. */
async function betaReacts(play) {
  const f = await replied();
  const answers = [];
  f.adapter.next.push(async (c) => {
    play((args) => answers.push(c.tools.react(args).message), f, c);
  });
  const before = f.adapter.calls.length;
  f.rt.sendMessage(f.t.id, { text: '@beta anything to add?' });
  await settle(f.rt);
  return { ...f, answers, woke: f.adapter.calls.slice(before).map((c) => c.handle) };
}

test('#2384: an agent that reacts to another is asked once a turn whether it means to wake it', async () => {
  const f = await betaReacts((react, { reply }) => {
    react({ id: reply.id, emoji: '👍' });
    react({ id: reply.id, emoji: '✅' });
  });
  assert.match(f.answers[0], ASKS);
  assert.equal(f.answers[1], 'You reacted ✅ to alpha’s message.', 'not again');
});

test('#2384: what the agent then writes is its answer: it posts as written, and an @ in it wakes', async () => {
  const words = 'I reacted to @alpha’s message.';
  const f = await betaReacts((react, { reply }, c) => {
    react({ id: reply.id, emoji: '👍' });
    c.text(words);
  });
  assert.ok(
    f.store.items(f.t.id).some((i) => i.handle === 'beta' && i.text === words),
    'unedited',
  );
  assert.deepEqual(f.woke.slice(0, 2), ['beta', 'alpha'], 'and alpha wakes');
});

test('#2384: no question where none is meant: the person’s message, its own, a reaction taken back, or one that ends the turn', async () => {
  const f = await betaReacts((react, { question, reply }) => {
    react({ id: question.id, emoji: '👍' });
    react({ id: reply.id, emoji: '🚩', end: true });
  });
  assert.deepEqual(f.answers, [
    'You reacted 👍 to the person’s message.',
    'You reacted 🚩 to alpha’s message. Your turn ends here: what you write now isn’t posted.',
  ]);
  const back = await replied();
  reactTool(back.rt.threads, back.beta, { id: back.reply.id, emoji: '👍' });
  assert.equal(reactTool(back.rt.threads, back.beta, { id: back.reply.id, emoji: '👍' }, {}).message, 'You took back your 👍 on alpha’s message.');
  assert.equal(reactTool(back.rt.threads, back.alpha, { id: back.reply.id, emoji: '👍' }, {}).message, 'You reacted 👍 to your own message.');
});
