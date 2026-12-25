// Who is in a topic thread now (#2584, app/js/in-thread.mjs): the line in its panel and its row on the Threads page.
// The conversation’s own agents that spoke there or started it, while they’re still in the conversation, and temporary
// agents only while they’re at work there. One that left, or a temporary agent that finished, isn’t named, though its
// handle stays among the thread’s speakers.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentsInThread } from '../app/js/in-thread.mjs';

/** A conversation `room` with a topic thread `topic` that @critic started, and these sessions in the room. */
function stateWith(/** @type {any[]} */ sessions, /** @type {Record<string, any>} */ personas = {}) {
  return {
    threads: {
      room: { id: 'room', members: sessions.map((se) => se.id) },
      topic: { id: 'topic', kind: 'topic', parentId: 'room', woke: 'critic' },
      other: { id: 'other', kind: 'topic', parentId: 'room' },
    },
    sessions: Object.fromEntries(sessions.map((se) => [se.id, se])),
    personas,
  };
}
const critic = { id: 'se-critic', handle: 'critic', personaId: 'p-critic' };
const gpt = { id: 'se-gpt', handle: 'gpt', personaId: 'p-gpt' };
const finch = { id: 'se-finch', handle: 'honest-finch', personaId: 'p-finch' };
const lotus = { id: 'se-lotus', handle: 'bright-lotus', personaId: 'p-lotus' };
const kids = {
  'p-finch': { id: 'p-finch', child: { by: 'se-critic', level: 1, topicId: 'topic' } },
  'p-lotus': { id: 'p-lotus', child: { by: 'se-critic', level: 1, topicId: 'other' } },
};
const handles = (/** @type {any[]} */ list) => list.map((se) => se.handle);

test('a temporary agent that spoke there and finished isn’t named; the room’s agent that spoke still is', () => {
  const speakers = ['gpt', 'honest-finch'];
  assert.deepEqual(handles(agentsInThread(stateWith([critic, gpt, finch], kids), speakers, 'topic')), ['critic', 'gpt', 'honest-finch']);
  // It finished: it left the room, and its persona with it.
  assert.deepEqual(handles(agentsInThread(stateWith([critic, gpt]), speakers, 'topic')), ['critic', 'gpt']);
});

test('a temporary agent at work there is named before it has said a word; one at work in another thread isn’t, though it spoke here', () => {
  assert.deepEqual(handles(agentsInThread(stateWith([critic, finch, lotus], kids), ['bright-lotus'], 'topic')), ['critic', 'honest-finch']);
});

test('a room agent removed from the conversation drops off, the one it started with too', () => {
  assert.deepEqual(handles(agentsInThread(stateWith([gpt]), ['gpt', 'critic'], 'topic')), ['gpt']);
  assert.deepEqual(handles(agentsInThread(stateWith([]), ['gpt', 'critic'], 'topic')), []);
});

test('a session kept only for a retired fork isn’t in it', () => {
  assert.deepEqual(handles(agentsInThread(stateWith([critic, { ...gpt, retiredFork: true }]), ['gpt'], 'topic')), ['critic']);
});

test('a thread the page doesn’t have names no one', () => {
  assert.deepEqual(agentsInThread(stateWith([critic]), ['critic'], 'gone'), []);
});

test('a temporary agent that stays is named, once it has given its result, where it spoke and where it answers now', () => {
  const stays = { ...kids, 'p-lotus': { id: 'p-lotus', child: { ...kids['p-lotus'].child, stay: true, resulted: true } } };
  assert.deepEqual(handles(agentsInThread(stateWith([critic, lotus], stays), ['bright-lotus'], 'topic')), ['critic', 'bright-lotus'], 'it spoke here');
  const answering = { ...lotus, sideTurn: { threadId: 'topic' } };
  assert.deepEqual(handles(agentsInThread(stateWith([critic, answering], stays), [], 'topic')), ['critic', 'bright-lotus'], 'it answers here now');
  assert.deepEqual(handles(agentsInThread(stateWith([critic, lotus], stays), [], 'topic')), ['critic'], 'neither');
});
