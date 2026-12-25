// #2590 (designs/architecture/stand-in.md, “What it may do” and “How a decision shows”): a review that has waited on the
// person for an hour gets the stand-in’s verdict through the person’s own path, marked as the stand-in’s, and the
// person’s own verdict after it stands over it. And the rules every ask is held to: the words that hold a room, and
// the one shape of a decision.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStandIn, setStandIn } from '../server/stand-in.mjs';
import { records } from '../server/stand-in-record.mjs';
import { standing } from '../shared/review-states.mjs';
import { decisionIn } from '../shared/stand-in.mjs';
import * as arrange from './arrange.mjs';
import { room } from './review-required-fixture.mjs';

const HOUR = 3600_000;
const NONE = { judgment: 'none', why: 'Nothing they said bears on the review.' };

/**
 * A review that names the person, with the stand-in on, the person’s ask an hour and more before it. Its model answers
 * `answer`, or what `answer` gives as it is asked. @param {any} answer @param {number} [asks]  counts the asks
 */
async function review(answer, asks = { n: 0 }) {
  const s = room({ required: ['you'] });
  await s.settle();
  const said = () => (typeof answer === 'function' ? answer(s) : answer);
  const ask = async () => {
    asks.n++;
    return { text: JSON.stringify(said()) };
  };
  s.rt.adapters.models = /** @type {any} */ ({ list: async () => ({ models: [] }), tries: { ask } });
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
  const s = await review({
    decision: 'review',
    verdict: 'request_changes',
    text: 'Too long: they asked for a short plan.',
    why: 'They asked for short.',
    intent: NONE,
  });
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
  const s = await review({ decision: 'review', verdict: 'approve', why: 'Short, as asked.', intent: NONE });
  await look(s);
  assert.equal(standing(s.item(), 'you'), 'approve');
  await s.you('request_changes', [{ line: 3, text: 'No, index last.' }]);
  await s.done();
  assert.equal(standing(s.item(), 'you'), 'request_changes', 'the person reverses it');
});

test('the person’s verdict sent while the stand-in is asked stands: the stand-in’s is dropped inside the review’s write', async () => {
  /** @type {Promise<any> | null} */
  let theirs = null;
  const s = await review((/** @type {any} */ s) => {
    theirs = s.you('approve');
    return { decision: 'review', verdict: 'request_changes', text: 'Too long.', why: 'Short, they said.', intent: NONE };
  });
  await look(s);
  await theirs;
  await s.done();
  assert.equal(standing(s.item(), 'you'), 'approve', 'the person’s approval stands');
  assert.equal(records(s.rt)[0].outcome, 'dropped');
  assert.equal(records(s.rt)[0].dropped, 'the person came back');
  assert.equal(s.store.pending.items(s.t.id).filter((/** @type {any} */ x) => x.kind === 'voice' && x.standIn).length, 0);
  const told = s.rt.delivery.inbox(s.se('author').id).filter((/** @type {any} */ e) => e.text === 'The person’s stand-in');
  assert.equal(told.length, 0, 'the author was told nothing of a verdict that didn’t land');
});

test('an app review isn’t asked about: the stand-in can’t name a part of the app to comment on', async () => {
  const asks = { n: 0 };
  const s = await review({ decision: 'review', verdict: 'approve', why: 'Fine.', intent: NONE }, asks);
  arrange.setItem(s.rt, s.t.id, s.item().id, { block: { ...s.item().block, format: 'app' } });
  await look(s);
  assert.equal(asks.n, 0);
  assert.equal(records(s.rt).length, 0);
});

test('a review that waits on its author isn’t the person’s to answer, whatever the author’s need says', async () => {
  const asks = { n: 0 };
  const s = await review({ decision: 'review', verdict: 'approve', why: 'Fine.', intent: NONE }, asks);
  await s.you('request_changes', [{ line: 3, text: 'Why first?' }]);
  await s.done();
  // The person’s request three hours ago and the review two, so only whom it waits on keeps the stand-in out.
  for (const x of s.store.pending.items(s.t.id).filter((/** @type {any} */ x) => x.kind === 'voice'))
    arrange.setItem(s.rt, s.t.id, x.id, { at: Date.now() - 3 * HOUR });
  arrange.setItem(s.rt, s.t.id, s.item().id, { at: Date.now() - 2 * HOUR });
  arrange.setSession(s.rt, s.se('author').id, { needs: { kind: 'review', itemId: s.item().id, text: 'review' }, state: 'needs' });
  await look(s);
  assert.equal(asks.n, 0);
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
    decision: { decision: 'answer', why: 'They chose A twice.', evidence: ['chose A'], intent: null, selected: ['a'], other: '', values: null },
  });
  assert.equal(decisionIn('{"decision":"leave","why":"Not theirs to guess."}', 'end').ok, true);
});
