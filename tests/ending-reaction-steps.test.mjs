// #2752: the rules for an ending reaction to the person’s own question, when a step they depend on fails or is done by
// a subagent. A look that failed still means the words before it were written before the agent knew; a subagent’s
// reaction the tool held open is its own, never its parent’s; and what isn’t a look or isn’t words changes nothing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noteAnswer } from '../server/empty-reply.mjs';
import { owesAnswer, wroteWords } from '../server/ending-reaction.mjs';
import { ANSWER, ENDS, HELD, POSTED, personAsks, personAsksTwice, QUESTION, said } from './ending-reaction-asked-fixture.mjs';

test('#2752: a line before a look that failed isn’t the answer, so the answer after the reaction is posted', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.text('Let me look at revision 1.');
    const r = c.tools.read_message({ id: 'it_nowhere' });
    assert.equal(r.ok, false, JSON.stringify(r).slice(0, 200));
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.match(said(f, 'alpha').join(''), /Revision 1: solid magenta-pink/);
});

test('#2752: a line before view_app on another computer, which answers ok: false, isn’t the answer either', () => {
  const turn = {};
  wroteWords(turn);
  const r = { ok: false, message: 'view_app can’t send a picture to an agent on another computer yet. What Postbox knows of app_1 without one: …' };
  noteAnswer(turn, 'view_app', r);
  assert.equal(owesAnswer(turn, { id: 'q' }, [{ source: 'person', itemId: 'q' }]), true);
});

test('#2752: blank text after the look isn’t words, so the answer after the reaction is posted', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.tools.read_message({ id });
    c.text('\n\n');
    c.tools.react({ id, emoji: '✅', end: true });
    c.text(ANSWER);
  });
  assert.match(answers[0], HELD);
  assert.match(said(f, 'alpha').join(''), /Revision 1: solid magenta-pink/);
});

test('#2752: a call that is no look, such as an ordinary reaction, keeps the answer before it', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.tools.read_message({ id });
    c.text(ANSWER);
    c.tools.react({ id, emoji: '👍' });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('I reacted and am not replying.');
  });
  assert.match(answers[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

const REACT = 'mcp__postbox__react';

test('#2752: a subagent’s ending reaction the tool held open doesn’t pass for its parent’s own later one', async () => {
  const { f, answers } = await personAsks(QUESTION, async (c, id) => {
    c.toolUse({ id: 'u1', name: REACT, who: 'helper', input: { id, emoji: '👍', end: true } });
    c.tools.react({ id, emoji: '👍', end: true });
    c.text(ANSWER);
    c.toolUse({ id: 'u2', name: REACT, input: { id, emoji: '✅', end: true } });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('I’m not replying.');
  });
  assert.match(answers[0], HELD);
  assert.match(answers[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), [ANSWER]);
});

test('#2752: the same for a subagent’s reaction held open because its parent hadn’t reported its work', async () => {
  const { f, answers } = await personAsks('@alpha edit terms.md', async (c, id) => {
    c.activity({ id: 's1', label: 'Edit terms.md', state: 'done' });
    c.toolUse({ id: 'u1', name: REACT, who: 'helper', input: { id, emoji: '👍', end: true } });
    c.tools.react({ id, emoji: '👍', end: true });
    c.text('terms.md is done.');
    c.toolUse({ id: 'u2', name: REACT, input: { id, emoji: '✅', end: true } });
    c.tools.react({ id, emoji: '✅', end: true });
    c.text('I’m not replying.');
  });
  assert.match(answers[0], /You haven’t said what you did this turn/);
  assert.match(answers[1], ENDS);
  assert.deepEqual(said(f, 'alpha'), ['terms.md is done.']);
});

test('#2752: a subagent’s held reaction to one of two questions doesn’t use up its parent’s hold for that one', async () => {
  const { f, answers } = await personAsksTwice('@alpha what color was revision 1?', '@alpha and revision 2?', async (c, [, second]) => {
    c.text('Revision 1 was magenta-pink.');
    c.toolUse({ id: 'u1', name: REACT, who: 'helper', input: { id: second, emoji: '👍', end: true } });
    c.tools.react({ id: second, emoji: '👍', end: true });
    c.toolUse({ id: 'u2', name: REACT, input: { id: second, emoji: '✅', end: true } });
    c.tools.react({ id: second, emoji: '✅', end: true });
    c.text('Revision 2 was green.');
  });
  assert.match(answers[1], POSTED);
  assert.match(said(f, 'alpha').join(''), /Revision 2 was green\./);
});
