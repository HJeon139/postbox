// What still stands over a room’s life: a request done and then reopened, a rejection given as a review’s answer, and a
// stand-in’s answer, which neither keeps nor drops one (server/standing-reader.mjs, #2310).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askedFor, askedText } from '../server/standing-ask.mjs';
import { readStanding } from '../server/standing-reader.mjs';
import { add, agent, keptOf, readIn, room, said } from './standing-fake.mjs';

const ASK = 'Record a normal build with the progress bar filling.';
const turn = { asked: { message: { kind: 'input', entries: [{ from: 'builder', source: 'mention', itemId: 'it_m' }] } }, threadId: 'th' };
/** The ids of the kept part’s lines. @param {string} text */
const keptIds = (text) => [...text.matchAll(/^\[(\w+)\] To [^:]*, (?:request|rule|rejection): .* has it whole\)$/gm)].map((m) => m[1]);
const notes = (/** @type {number} */ n) =>
  Array.from({ length: n }, (_, i) => said(`it_n${i}`, `Note ${i}: the benchmark is still running, so keep going with the other issues.`));

test('a request dropped as done is gone; the message that reopens it is kept, and is there 40 messages later', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_ask', ASK)]);
  const { rt } = room(items, [
    { keep: [{ id: 'it_ask', as: 'request', sentence: ASK }] },
    { drop: [{ id: 'it_ask', why: 'done', quote: 'That recording is what I wanted' }] },
    { keep: [{ id: 'it_again', as: 'request', sentence: 'Record it again with the new bar.' }] },
  ]);
  await readStanding(rt, 'th');
  add(items, [agent('it_rec', 'Posted the recording.'), said('it_ok', 'That recording is what I wanted, thanks.')]);
  await readStanding(rt, 'th');
  assert.deepEqual(keptOf(items), {}, 'done');
  add(items, [said('it_again', 'The bar changed. Record it again with the new bar.')]);
  await readStanding(rt, 'th');
  add(items, notes(40));
  const text = askedText(askedFor(rt, turn));
  assert.deepEqual(keptIds(text), ['it_again']);
  assert.match(text, /^\[it_again\] To lead, request: Record it again with the new bar\./m);
});

test('a rejection given as a review’s “request changes” is kept, from its comments', async () => {
  const items = /** @type {any[]} */ ([]);
  const comment = 'Don’t use the benchmark clip in the release post.';
  add(items, [
    { id: 'it_rv', kind: 'block', handle: 'lead', block: { type: 'review', title: 'Release post', content: 'The post, with the clip.' } },
    {
      id: 'it_ans',
      kind: 'voice',
      text: 'Asked for changes: Release post',
      blockItemId: 'it_rv',
      answerTo: { id: 'post', type: 'review', handle: 'lead' },
      comments: [{ line: 3, text: comment }],
    },
  ]);
  const { rt } = room(items, [{ keep: [{ id: 'it_ans', as: 'rejection', sentence: comment }] }]);
  await readStanding(rt, 'th');
  assert.deepEqual(readIn(rt.prompts[0]), ['it_ans']);
  assert.ok(rt.prompts[0].includes('The post, with the clip.'), 'read against the block it answers');
  add(items, notes(40));
  assert.match(askedText(askedFor(rt, turn)), /^\[it_ans\] To lead, rejection: Don’t use the benchmark clip in the release post\./m);
});

test('a stand-in’s answer neither keeps nor drops one', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_ask', ASK)]);
  const { rt } = room(items, [
    { keep: [{ id: 'it_ask', as: 'request', sentence: ASK }] },
    {
      keep: [{ id: 'it_si', as: 'rule', sentence: 'Approved: the clip.' }],
      drop: [{ id: 'it_ask', why: 'done', quote: 'Approved: the clip.' }],
    },
  ]);
  await readStanding(rt, 'th');
  add(items, [{ id: 'it_si', kind: 'voice', standIn: true, text: 'Approved: the clip.', blockItemId: 'it_b', answerTo: { handle: 'lead' } }]);
  assert.deepEqual(await readStanding(rt, 'th'), { read: 0, more: false }, 'no call reads it');
  add(items, [said('it_hi', 'Hello again.')]);
  await readStanding(rt, 'th');
  assert.deepEqual(readIn(rt.prompts[1]), ['it_hi']);
  assert.deepEqual(keptOf(items), { it_ask: { as: 'request', sentence: ASK } }, 'its words are no one’s to keep or quote');
});
