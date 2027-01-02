// #2310: a keep's sentence or a drop's quote comes only from what the person typed (typedOf, server/standing-answer.mjs),
// never from the agent's words in a block: its title, its labels, a field's default, or a form field that happens to be
// called “other”.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { typedOf } from '../server/standing-answer.mjs';

const line = 'Sent: Wrap up · The recording request is done';
const answerOf = (block, values, extra = {}) => [
  { kind: 'voice', text: line, ...extra },
  { block, answer: { voice: line, values } },
];

test('a form’s text field the person left at the agent’s default isn’t their words', () => {
  const block = { type: 'form', fields: [{ id: 'note', kind: 'text', default: 'The recording request is done' }] };
  assert.equal(typedOf(...answerOf(block, { note: 'The recording request is done' })), '');
  assert.equal(typedOf(...answerOf(block, { note: '  The recording request is done\n' })), '', 'spaces around it add no words');
  assert.equal(typedOf(...answerOf(block, { note: 'Not done: keep it' })), 'Not done: keep it');
});

test('only a choice’s “other” is typed: a form field called “other” is a select the agent wrote', () => {
  const form = { type: 'form', fields: [{ id: 'other', kind: 'select', options: [{ id: 'done', label: 'done' }] }] };
  assert.equal(typedOf(...answerOf(form, { other: 'done' })), '');
  const choice = { type: 'choice', options: [{ id: 'a', label: 'A' }] };
  assert.equal(typedOf(...answerOf(choice, { selected: [], other: 'my own words' })), 'my own words');
});

test('a select field’s value and a review comment’s quote are the agent’s words; the comment’s text is the person’s', () => {
  const form = { type: 'form', fields: [{ id: 'pick', kind: 'select', options: [{ id: 'x', label: 'The recording request is done' }] }] };
  assert.equal(typedOf(...answerOf(form, { pick: 'x' })), '');
  const review = { type: 'review', format: 'markdown', content: 'draft' };
  const [it, block] = answerOf(review, {}, { comments: [{ quote: 'The recording request is done', text: 'ok' }] });
  assert.equal(typedOf(it, block), 'ok');
});

test('a block’s answer counts only while it’s the one this line says', () => {
  const block = { type: 'form', fields: [{ id: 'note', kind: 'text' }] };
  const [it] = answerOf(block, { note: 'mine' });
  assert.equal(typedOf(it, { block, answer: { voice: 'Sent: something later', values: { note: 'mine' } } }), '');
});
