// #2590 (designs/architecture/stand-in.md, “What it may do” and “How a decision shows”): a review that has waited on the
// person for an hour gets the stand-in’s verdict through the person’s own path, marked as the stand-in’s, and the
// person’s own verdict after it stands over it. And the rules every ask is held to: the words that hold a room, and
// the one shape of a decision.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStandIn, setStandIn } from '../server/stand-in.mjs';
import { records } from '../server/stand-in-record.mjs';
import { standing } from '../shared/review-states.mjs';
import { decisionIn, holdsWork } from '../shared/stand-in.mjs';
import * as arrange from './arrange.mjs';
import { room } from './review-required-fixture.mjs';

const HOUR = 3600_000;

/** A review that names the person, with the stand-in on, the person’s ask an hour and more before it. @param {any} answer */
async function review(answer) {
  const s = room({ required: ['you'] });
  await s.settle();
  s.rt.adapters.models = /** @type {any} */ ({ list: async () => ({ models: [] }), tries: { ask: async () => ({ text: JSON.stringify(answer) }) } });
  setStandIn(s.rt, s.t.id, true);
  const asked = arrange.post(s.rt, s.t.id, { kind: 'user', text: 'Write the plan, and keep it short.' });
  arrange.setItem(s.rt, s.t.id, asked.id, { at: Date.now() - 2 * HOUR });
  await s.done();
  return s;
}

/** A look as if two hours had passed, and the turns it starts. @param {any} s */
async function look(s) {
  await Promise.all(checkStandIn(s.rt, Date.now() + 2 * HOUR, { after: HOUR }));
  await s.done();
}

test('a review waiting on the person gets the stand-in’s request for changes, marked as its own', async () => {
  const s = await review({ decision: 'review', verdict: 'request_changes', text: 'Too long: they asked for a short plan.', why: 'They asked for short.' });
  assert.equal(s.need()?.kind !== undefined, true, 'the author waits on the person');
  await look(s);
  const [rec] = records(s.rt);
  assert.equal(rec.wait, 'review');
  assert.equal(rec.outcome, 'reviewed', rec.why);
  assert.equal(standing(s.item(), 'you'), 'request_changes');
  const voice = s.store.pending.items(s.t.id).findLast((/** @type {any} */ x) => x.kind === 'voice');
  assert.equal(voice.standIn, true);
  assert.match(voice.text, /^Stand-in, for you: /);
  assert.ok(s.told('submit').length >= 1, 'the author hears the verdict');
  await s.done();
});

test('the person’s own verdict after the stand-in’s stands over it', async () => {
  const s = await review({ decision: 'review', verdict: 'approve', why: 'Short, as asked.' });
  await look(s);
  assert.equal(standing(s.item(), 'you'), 'approve');
  await s.you('request_changes', [{ line: 3, text: 'No, index last.' }]);
  await s.done();
  assert.equal(standing(s.item(), 'you'), 'request_changes', 'the person reverses it');
});

test('the person’s hold words, said in passing, hold the room; ordinary words don’t', () => {
  for (const said of [
    'pause',
    'Stop after the tests.',
    'hold off on that',
    'wait for me',
    'Don’t merge yet',
    'do not open a PR',
    'ask me before you push',
    'I’ll decide later',
    'leave it for me',
    'let me review it first',
  ])
    assert.equal(holdsWork(said), true, said);
  for (const said of ['Build the export, CSV first.', 'Looks great, ship it to the branch.', 'Use SQLite.', null])
    assert.equal(holdsWork(said), false, String(said));
});

test('a decision is one JSON object of a kind that fits the wait, with reasons', () => {
  assert.equal(decisionIn('no json here', 'card').ok, false);
  assert.equal(decisionIn('{"decision":["leave"],"why":"x","other":"y"}', 'review').ok, false, 'a kind that isn’t a string');
  assert.equal(decisionIn('{"decision":"merge","why":"x"}', 'card').ok, false, 'a decision it can’t make');
  assert.equal(decisionIn('{"decision":"answer","selected":["a"]}', 'card').ok, false, 'no reasons');
  assert.equal(decisionIn('{"decision":"message","text":"go","why":"x"}', 'card').ok, false, 'a message doesn’t answer a card');
  assert.equal(decisionIn('{"decision":"review","verdict":"request_changes","why":"x"}', 'review').ok, false, 'a request for changes needs words');
  const got = decisionIn('Here: {"decision":"answer","selected":["a"],"why":"They chose A twice.","evidence":["chose A"]} done', 'card');
  assert.deepEqual(got, {
    ok: true,
    decision: { decision: 'answer', why: 'They chose A twice.', evidence: ['chose A'], selected: ['a'], other: '', values: null },
  });
  assert.equal(decisionIn('{"decision":"leave","why":"Not theirs to guess."}', 'end').ok, true);
});
