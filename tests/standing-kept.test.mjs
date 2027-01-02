// What still stands, in every turn: the kept part of what the person has said (server/standing-kept.mjs, #2310;
// designs/architecture/walk-away-uat.md, “What stays in front of agents”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedFor, askedText } from '../server/standing-ask.mjs';

/** A conversation th and a topic thread tp off it, each with its items, newest last. @param {any[]} conv @param {any[]} [topic] */
function room(conv, topic = []) {
  for (const list of [conv, topic])
    list.forEach((it, i) => {
      it.at = i;
    });
  return {
    store: { items: (/** @type {string} */ id) => ({ th: conv, tp: topic })[id] ?? [] },
    threads: { lineage: (/** @type {string} */ id) => (id === 'tp' ? ['tp', 'th'] : [id]) },
    sessions: { in: () => [] },
    delivery: { inbox: () => [] },
  };
}
/** One of the person’s messages, kept as `as` when given. @param {string} id @param {string} [as] @param {string[]} [to] */
const said = (id, as, to = ['lead']) => ({
  id,
  kind: 'user',
  text: `Message ${id}. It says what ${id} asks for.`,
  to,
  ...(as ? { kept: { as, sentence: `It says what ${id} asks for.` } } : {}),
});
const turn = (threadId = 'th', itemIds = /** @type {string[]} */ ([]), sessionId = 'se_a') => ({
  asked: { message: { kind: 'input', entries: itemIds.map((itemId) => ({ from: 'you', source: 'person', itemId })) } },
  threadId,
  sessionId,
});
/** The ids of the kept part’s lines, in order. @param {string} text */
const keptIds = (text) => [...text.matchAll(/^\[(\w+)\] To [^:]*, (?:request|rule|rejection): .* has it whole\)$/gm)].map((m) => m[1]);
/** The ids of the newest list’s messages. @param {string} text */
const newestIds = (text) => [...text.matchAll(/^\[(\w+)\] To [^:]*: (?!.* has it whole\)$)/gm)].map((m) => m[1]);

test('a kept item is a line of its own under the heading, given once and not in the newest list', () => {
  const text = askedText(askedFor(room([said('it_a', 'request'), said('it_b'), said('it_c', 'rejection')]), turn()));
  assert.match(text, /Still standing: the person asked for these, or turned them down\./);
  assert.match(text, /^\[it_a\] To lead, request: It says what it_a asks for\. \(read_message \{ id: "it_a" \} has it whole\)$/m);
  assert.deepEqual(keptIds(text), ['it_a', 'it_c']);
  assert.deepEqual(newestIds(text), ['it_b'], 'the newest list leaves out what the kept part gives');
  assert.ok(text.indexOf('Still standing') < text.indexOf('[it_b]'), 'the kept part, then the newest');
});

test('whom a kept line is to stops at a handle’s end within 40 characters, with how many others', () => {
  const to = ['scrum-master', 'builder-b', 'builder-d', 'developer', 'beta'];
  const text = askedText(askedFor(room([said('it_a', 'rule', to), said('it_b', 'rule', [])]), turn()));
  assert.match(text, /^\[it_a\] To scrum-master and builder-b and 3 others, rule: /m);
  assert.match(text, /^\[it_b\] To the room, rule: /m);
});

test('one the turn gives by itself, or the person removed for this agent, isn’t in the kept part', () => {
  const items = [said('it_a', 'request'), { ...said('it_b', 'rule'), removedFor: ['se_a'] }, said('it_c', 'rejection')];
  assert.deepEqual(keptIds(askedText(askedFor(room(items), turn('th', ['it_c'])))), ['it_a']);
  assert.deepEqual(keptIds(askedText(askedFor(room(items), turn('th', [], 'se_b')))), ['it_a', 'it_b', 'it_c']);
});

test('in a topic thread, 4 places are its own: the conversation’s oldest requests make way, and go in the newest list', () => {
  const kinds = ['request', 'rule', 'request', 'rejection', 'request', 'request', 'rule', 'request', 'request', 'rule', 'request', 'request'];
  const conv = kinds.map((as, i) => said(`it_c${i}`, as));
  const topic = [said('it_t0', 'request'), said('it_t1', 'rule'), said('it_t2', 'request'), said('it_t3', 'rejection')];
  const text = askedText(askedFor(room(conv, topic), turn('tp')));
  const requests = conv.filter((it) => it.kept.as === 'request').map((it) => it.id);
  const out = requests.slice(0, 4);
  assert.deepEqual(
    keptIds(text),
    [...conv.map((it) => it.id).filter((id) => !out.includes(id)), ...topic.map((it) => it.id)],
    'the conversation’s 8, then the thread’s own 4',
  );
  assert.deepEqual(newestIds(text), out, 'the 4 left out are the conversation’s oldest requests, listed as any message');
  assert.deepEqual(
    keptIds(askedText(askedFor(room(conv, topic), turn('th')))),
    conv.map((it) => it.id),
    'the conversation’s own turns carry its 12',
  );
});

test('with more than 12 kept, rules and rejections stay while a request is left to make way', () => {
  const conv = [said('it_r0', 'rule'), ...Array.from({ length: 12 }, (_, i) => said(`it_q${i}`, 'request')), said('it_r1', 'rejection')];
  const ids = keptIds(askedText(askedFor(room(conv), turn())));
  assert.equal(ids.length, 12);
  assert.ok(ids.includes('it_r0') && ids.includes('it_r1'));
  assert.ok(!ids.includes('it_q0') && !ids.includes('it_q1'), 'the two oldest requests make way');
});

test('in a topic thread with more than 4 of its own kept, a turn carries 4 of them, its oldest requests making way, and 8 of the conversation’s', () => {
  const conv = Array.from({ length: 12 }, (_, i) => said(`it_c${i}`, i % 3 ? 'request' : 'rule'));
  const kinds = ['request', 'rule', 'request', 'request', 'rejection', 'request'];
  const topic = kinds.map((as, i) => said(`it_t${i}`, as));
  const ids = keptIds(askedText(askedFor(room(conv, topic), turn('tp'))));
  assert.deepEqual(
    ids.filter((id) => id.startsWith('it_t')),
    ['it_t1', 'it_t3', 'it_t4', 'it_t5'],
    'the thread’s own 4: its two oldest requests make way',
  );
  assert.equal(ids.filter((id) => id.startsWith('it_c')).length, 8, 'and 8 of the conversation’s');
});

test('the count of earlier messages leaves out kept ones older than the list’s window: each is given once, so counted once', () => {
  // 250 of the person’s messages: 3 kept among the oldest, past the newest 200 the list reads, and 1 kept among the newest.
  const conv = Array.from({ length: 250 }, (_, i) => said(`it_${i}`, [5, 17, 30, 240].includes(i) ? 'request' : undefined));
  const text = askedText(askedFor(room(conv), turn()));
  const earlier = Number(/^(\d+) earlier ones aren’t listed/m.exec(text)?.[1]);
  assert.deepEqual(keptIds(text), ['it_5', 'it_17', 'it_30', 'it_240']);
  assert.equal(earlier + keptIds(text).length + newestIds(text).length, 250, 'kept, listed or counted, each once');
});
