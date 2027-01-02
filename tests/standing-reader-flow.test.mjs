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

/**
 * A block of the agent’s, answered: its item, and the person’s line in their voice, it_line<n>.
 * @param {any} block @param {{ action: string, values?: any, voice: string }} answer @param {string} [n]
 */
function answered(block, { action, values = {}, voice }, n = '') {
  return [
    { id: `it_blk${n}`, kind: 'block', handle: 'lead', block, answered: true, answer: { action, values, voice } },
    {
      id: `it_line${n}`,
      kind: 'voice',
      text: voice,
      blockItemId: `it_blk${n}`,
      answerTo: { id: `b${n}`, type: block.type, handle: 'lead', title: block.title },
    },
  ];
}

test('an agent’s title on the person’s dismissal doesn’t end a kept request, though the line quotes it', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_ask', ASK)]);
  const title = 'The recording request is done';
  const { rt } = room(items, [{ keep: [{ id: 'it_ask', as: 'request', sentence: ASK }] }, { drop: [{ id: 'it_ask', why: 'done', quote: title }] }]);
  await readStanding(rt, 'th');
  add(items, answered({ type: 'confirm', title, statement: 'Close it?', confirmLabel: 'Close' }, { action: 'dismiss', voice: `Dismissed: ${title}` }));
  await readStanding(rt, 'th');
  assert.deepEqual(readIn(rt.prompts[1]), ['it_line'], 'the call read the dismissal');
  assert.deepEqual(keptOf(items), { it_ask: { as: 'request', sentence: ASK } }, 'the title is the agent’s words, not the person’s');
});

test('a keep’s sentence from a chosen option’s label isn’t kept: the label is the agent’s', async () => {
  const items = /** @type {any[]} */ ([]);
  const label = 'Post the benchmark clip on the release page';
  const options = [
    { id: 'post', label },
    { id: 'wait', label: 'Wait' },
  ];
  add(items, answered({ type: 'choice', title: 'Next step', options }, { action: 'choose', values: { selected: ['post'] }, voice: `Chose: ${label}` }));
  const { rt } = room(items, [{ keep: [{ id: 'it_line', as: 'request', sentence: label }] }]);
  await readStanding(rt, 'th');
  assert.deepEqual(readIn(rt.prompts[0]), ['it_line']);
  assert.deepEqual(keptOf(items), {});
});

test('what the person typed in an answer still drops and keeps: a choice’s other, and a form’s text', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_ask', ASK)]);
  const other = 'That recording is what I wanted';
  const rule = 'Never post a clip without its captions.';
  const { rt } = room(items, [
    { keep: [{ id: 'it_ask', as: 'request', sentence: ASK }] },
    { drop: [{ id: 'it_ask', why: 'done', quote: other }] },
    { keep: [{ id: 'it_line2', as: 'rule', sentence: rule }] },
  ]);
  await readStanding(rt, 'th');
  const choice = { type: 'choice', title: 'The recording', options: [{ id: 'ok', label: 'Fine' }], other: { label: 'Something else' } };
  add(items, answered(choice, { action: 'choose', values: { selected: [], other }, voice: `Chose: “${other}”` }, '1'));
  await readStanding(rt, 'th');
  assert.deepEqual(keptOf(items), {}, 'the other’s words end it');
  const form = { type: 'form', title: 'Release notes', fields: [{ id: 'note', label: 'Anything to add?', kind: 'longtext' }] };
  add(
    items,
    answered(form, { action: 'submit', values: { note: `Fine. ${rule}` }, voice: 'Sent: Release notes · Anything to add? “Fine. Never post a clip…”' }, '2'),
  );
  await readStanding(rt, 'th');
  assert.deepEqual(keptOf(items), { it_line2: { as: 'rule', sentence: rule } }, 'a form’s text keeps one, whole, though the line cuts it');
});
