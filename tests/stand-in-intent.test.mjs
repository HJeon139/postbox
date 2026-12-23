// #2590 (designs/architecture/stand-in.md, “Never against the person’s word”): whether what the person said holds a
// wait is the model’s judgment of their intent, not a list of words (the owner, 23 December 2026: “use AI models to
// judge and interpret intent”). A hold is recorded with their words and nothing is carried out; a narrowed ask or words
// that don’t bear on the wait go on; a missing or unclear judgment holds.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as arrange from './arrange.mjs';
import { HOUR, look, MIN, room } from './stand-in-fixture.mjs';

/** The answer a model gives that judges the person’s words as `judgment`, quoting `quote`, and picks SQLite. */
const judged = (/** @type {string} */ judgment, /** @type {string} */ quote) => () => ({
  decision: 'answer',
  selected: ['b'],
  why: 'They chose speed before.',
  intent: { judgment, quote, why: `They said “${quote}”.` },
});

test('a model that judges the person’s words to hold the wait holds it: recorded with their words, the card left theirs', async () => {
  const said = 'Looks good, but wait for me before you pick the store.';
  const r = room({ said, answer: judged('holds', 'wait for me before you pick the store') });
  await look(r.rt, r.at + 2 * HOUR);
  assert.match(r.prompts[0], /wait for me before you pick the store/, 'the model saw their words');
  assert.equal(r.item().answered, undefined, 'a decision marked held is never carried out');
  assert.equal(r.lines().length, 0);
  const [rec] = r.records();
  assert.equal(rec.outcome, 'held');
  assert.equal(rec.said, 'wait for me before you pick the store');
  assert.equal(rec.intent.judgment, 'holds');
  await look(r.rt, r.at + 3 * HOUR);
  assert.equal(r.records().length, 1, 'held once per leaf');
});

test('words a list would read as a hold are judged by intent: “don’t wait for me” and a narrowed ask go on', async () => {
  for (const [said, judgment] of [
    ['Don’t wait for me, pick whatever is fastest.', 'none'],
    ['Stop adding features, just fix bugs.', 'narrows'],
  ]) {
    const r = room({ said, answer: judged(judgment, said) });
    await look(r.rt, r.at + 2 * HOUR);
    assert.equal(r.records()[0]?.outcome, 'answered', `“${said}” doesn’t hold the store`);
    assert.equal(r.records()[0].intent.judgment, judgment);
    assert.deepEqual(r.item().answer.values.selected, ['b']);
  }
});

test('a cancel later in the room is read with the ask it cancels, newest first, and the model’s judgment decides', async () => {
  const r = room({ said: 'Never mind, go ahead without me.', answer: judged('none', 'Never mind, go ahead without me.') });
  const older = arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Wait for me before you pick the store.' });
  arrange.setItem(r.rt, r.t.id, older.id, { at: r.at - 30 * MIN });
  await look(r.rt, r.at + 2 * HOUR);
  const [prompt] = r.prompts;
  assert.ok(prompt.indexOf('Never mind, go ahead without me.') < prompt.indexOf('Wait for me before you pick the store.'), 'their newest word comes first');
  assert.equal(r.records()[0].outcome, 'answered');
});

test('a judgment that is missing, unknown or unquoted holds the wait: the stand-in never decides on a failed judgment', async () => {
  for (const intent of [null, { judgment: 'maybe', why: 'Unsure.' }, { judgment: 'narrows', why: 'Some limit.' }]) {
    const r = room({ answer: () => ({ decision: 'answer', selected: ['b'], why: 'Speed.', intent }) });
    await look(r.rt, r.at + 2 * HOUR);
    assert.equal(r.records()[0].outcome, 'held', JSON.stringify(intent));
    assert.match(r.records()[0].why, /missing or unclear/);
    assert.equal(r.item().answered, undefined);
  }
});
