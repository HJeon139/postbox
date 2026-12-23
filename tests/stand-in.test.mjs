// #2590 (designs/architecture/stand-in.md): in a room the person turned the stand-in on for, a card, a question or a
// stopped room that has waited on them an hour, with the person away and nothing they said holding it, is decided in
// their place, once, marked as the stand-in’s, and recorded. Never against the person’s word.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkStandIn, setStandIn, standInAfter } from '../server/stand-in.mjs';
import { NOT_THE_PERSON } from '../server/stand-in-act.mjs';
import { records } from '../server/stand-in-record.mjs';
import * as arrange from './arrange.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;

/**
 * A room with the stand-in on, where the person asked for work 10 minutes before @alpha’s choice card. The model answers
 * what `answer` says; each ask it was given is kept.
 * @param {{ said?: string, answer?: (prompt: string) => any, on?: boolean, other?: boolean }} [o]
 */
function room({
  said = 'Build the export, CSV first.',
  answer = () => ({ decision: 'answer', selected: ['b'], why: 'They chose speed before.', evidence: ['ship it'] }),
  on = true,
  other = false,
} = {}) {
  const f = setup();
  const prompts = /** @type {string[]} */ ([]);
  f.rt.adapters.models = /** @type {any} */ ({
    list: async () => ({ models: ['claude-opus-5-5', 'claude-haiku-5-5'] }),
    tries: {
      ask: async (/** @type {any[]} */ ...a) => {
        prompts.push(a[3].prompt);
        return { text: JSON.stringify(answer(a[3].prompt)) };
      },
    },
  });
  if (on) setStandIn(f.rt, f.t.id, true);
  const asked = arrange.post(f.rt, f.t.id, { kind: 'user', text: said });
  const block = {
    id: 'db',
    type: 'choice',
    version: 1,
    prompt: 'Which store?',
    fallback: 'Which store?',
    options: [
      { id: 'a', label: 'Postgres' },
      { id: 'b', label: 'SQLite' },
    ],
    ...(other ? { other: { label: 'Other' } } : {}),
  };
  const card = arrange.post(f.rt, f.t.id, { kind: 'block', sessionId: f.alpha.id, handle: 'alpha', turnId: 'turn_last', valid: true, block });
  const at = Date.now();
  arrange.setItem(f.rt, f.t.id, asked.id, { at: at - 10 * MIN });
  arrange.setSession(f.rt, f.alpha.id, { needs: { kind: 'block', itemId: card.id, text: 'Which store?' }, state: 'needs' });
  const item = () => f.rt.store.pending.item(f.t.id, card.id);
  const lines = () => f.rt.store.pending.items(f.t.id).filter((/** @type {any} */ x) => x.kind === 'system' && x.variant === 'stand-in');
  const inbox = () => f.rt.delivery.inbox(f.alpha.id);
  return { ...f, card, item, at, prompts, lines, inbox, records: () => records(f.rt) };
}

/** Runs a look, and waits for its asks and the turns they start. @param {any} rt @param {number} now */
async function look(rt, now) {
  await Promise.all(checkStandIn(rt, now, { after: HOUR }));
  await settle(rt);
}

test('a card that has waited 59 minutes isn’t asked about; at 61 the stand-in answers it once, marked as its own', async () => {
  const r = room();
  await look(r.rt, r.at + 59 * MIN);
  assert.equal(r.prompts.length, 0, 'not before the hour');
  await look(r.rt, r.at + 61 * MIN);
  assert.equal(r.prompts.length, 1, 'asked once');
  assert.match(r.prompts[0], /Which store\?/, 'it saw the card');
  assert.match(r.prompts[0], /The person wrote: Build the export, CSV first\./, 'it saw the person’s own words as an example');
  assert.equal(r.item().answered, true);
  assert.deepEqual(r.item().answer.values.selected, ['b']);
  assert.equal(r.item().standIn.decision, 'answer');
  const voice = r.rt.store.pending.items(r.t.id).find((/** @type {any} */ x) => x.kind === 'voice');
  assert.equal(voice.standIn, true, 'the answer line is the stand-in’s');
  assert.match(voice.text, /^Stand-in, for you: /, 'never in the person’s voice');
  const [line] = r.lines();
  assert.match(line.text, /^Stand-in, for you after 1 h 1 min waiting, answered @alpha’s card “Which store\?”: SQLite/);
  assert.equal(line.why, 'They chose speed before.');
  assert.deepEqual(line.evidence, ['ship it']);
  assert.ok(
    r.inbox().some((/** @type {any} */ e) => e.message?.text?.startsWith(NOT_THE_PERSON)),
    'the agent is told it is the stand-in’s, and no go-ahead to merge or spend',
  );
  const [rec] = r.records();
  assert.equal(rec.outcome, 'answered');
  assert.equal(rec.wait, 'card');
  assert.equal(rec.waitedMs, 61 * MIN);
  assert.equal(rec.decision, 'answer');
  assert.equal(rec.harness, 'mock');
  assert.match(rec.saw, /Which store\?/, 'the record keeps what it saw');
  await look(r.rt, r.at + 3 * HOUR);
  assert.deepEqual(
    r.records().map((/** @type {any} */ x) => x.wait),
    ['card', 'end'],
    'the card isn’t asked about again; the agent’s reply after it is a new leaf, a quiet end',
  );
  await look(r.rt, r.at + 5 * HOUR);
  assert.equal(r.records().length, 2, 'and that leaf only once');
});

test('a hold in passing in the person’s newest message stops every ask in the room, and is recorded', async () => {
  for (const said of [
    'Looks good, but wait for me before you pick the store.',
    'Pause here.',
    'I’ll decide the store.',
    'Leave it for me.',
    'Don’t merge anything.',
  ]) {
    const r = room({ said });
    await look(r.rt, r.at + 2 * HOUR);
    assert.equal(r.prompts.length, 0, `“${said}” holds the room`);
    assert.equal(r.item().answered, undefined);
    assert.equal(r.records()[0]?.outcome, 'held', said);
    await look(r.rt, r.at + 3 * HOUR);
    assert.equal(r.records().length, 1, 'held once per leaf');
  }
});

test('the person back within the hour, or since the card, holds it; the switch off reads nothing', async () => {
  const back = room();
  arrange.post(back.rt, back.t.id, { kind: 'user', text: 'Checking in.' });
  await look(back.rt, Date.now() + 2 * HOUR);
  assert.equal(back.prompts.length, 0, 'they spoke since the card');
  assert.equal(back.records().length, 0, 'and that isn’t a hold: their next absence can still be stood in for');
  const off = room({ on: false });
  await look(off.rt, off.at + 2 * HOUR);
  assert.equal(off.prompts.length, 0);
  assert.equal(off.records().length, 0, 'a room with it off isn’t looked at');
});

test('the person coming back while it is asked drops its answer: nothing is half done', async () => {
  /** @type {any} */
  let r;
  r = room({
    answer: () => {
      arrange.post(r.rt, r.t.id, { kind: 'user', text: 'Back. Postgres, please.' });
      return { decision: 'answer', selected: ['b'], why: 'Speed.' };
    },
  });
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.prompts.length, 1);
  assert.equal(r.item().answered, undefined, 'the card is the person’s again');
  assert.equal(r.lines().length, 0);
  assert.equal(r.records()[0].outcome, 'dropped');
  assert.equal(r.records()[0].dropped, 'the person came back');
});

test('an option the card doesn’t list closes it and sends the stand-in’s words; one it takes as other answers it', async () => {
  const closed = room({ answer: () => ({ decision: 'answer', selected: [], other: 'DuckDB', why: 'They asked for analytics.' }) });
  await look(closed.rt, closed.at + 2 * HOUR);
  assert.equal(closed.records()[0].outcome, 'closed');
  assert.equal(closed.item().closed.by, 'person');
  assert.ok(closed.inbox().some((/** @type {any} */ e) => e.source === 'check' && /DuckDB/.test(e.message?.text ?? '')));
  const other = room({ other: true, answer: () => ({ decision: 'answer', selected: [], other: 'DuckDB', why: 'They asked for analytics.' }) });
  await look(other.rt, other.at + 2 * HOUR);
  assert.equal(other.records()[0].outcome, 'answered');
  assert.equal(other.item().answer.values.other, 'DuckDB');
});

test('a decision that doesn’t fit the wait is refused and recorded, and the card stays the person’s', async () => {
  const r = room({ answer: () => ({ decision: 'review', verdict: 'approve', why: 'Fine.' }) });
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.records()[0].outcome, 'refused');
  assert.match(r.records()[0].why, /doesn’t fit a wait on a card/);
  assert.equal(r.item().answered, undefined);
  const left = room({ answer: () => ({ decision: 'leave', why: 'They never chose a store.' }) });
  await look(left.rt, left.at + 2 * HOUR);
  assert.equal(left.records()[0].outcome, 'left');
  assert.equal(left.item().answered, undefined);
  assert.equal(left.lines().length, 0, 'leaving adds no line');
});

test('a confirm, a question card, a permission, a tool or view ask, a failed turn and a stopped chain are never asked about', async () => {
  const r = room();
  const post = (/** @type {any} */ item) => arrange.post(r.rt, r.t.id, { sessionId: r.alpha.id, handle: 'alpha', ...item });
  const choice = { type: 'choice', version: 1, prompt: 'Pick', fallback: 'Pick', options: [{ id: 'a', label: 'A' }] };
  const waits = [
    ['block', post({ kind: 'block', valid: true, block: { id: 'rm', type: 'confirm', version: 1, prompt: 'Delete the branch?', fallback: 'Delete?' } })],
    ['block', post({ kind: 'block', valid: true, question: true, block: { id: 'q', ...choice } })],
    ['permission', post({ kind: 'permission', summary: 'run rm', status: 'open' })],
    ['toolask', post({ kind: 'toolask', label: 'Shell', tool: 'shell', status: 'open' })],
    ['viewask', post({ kind: 'viewask', status: 'open' })],
    ['failed', post({ kind: 'agent', text: 'Failed.', status: 'failed' })],
    ['hop', post({ kind: 'hop', from: 'alpha', to: 'beta', status: 'open', text: 'please' })],
  ];
  for (const [kind, it] of waits) {
    arrange.setSession(r.rt, r.alpha.id, { needs: { kind, itemId: it.id, text: kind }, state: 'needs' });
    await look(r.rt, Date.now() + 2 * HOUR);
  }
  assert.equal(r.prompts.length, 0);
  assert.equal(r.records().length, 0);
});

test('a wait the person has seen is theirs, and a newer one past the hour is still asked about', async () => {
  const r = room();
  arrange.setItem(r.rt, r.t.id, r.card.id, { at: r.at - 3 * HOUR });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: r.card.id, text: 'Which store?' }, state: 'needs' });
  const said = r.rt.store.pending.items(r.t.id).find((/** @type {any} */ x) => x.kind === 'user');
  arrange.setItem(r.rt, r.t.id, said.id, { at: r.at - 150 * MIN });
  const block = { id: 'fmt', type: 'choice', version: 1, prompt: 'Which format?', fallback: 'Which format?', options: [{ id: 'b', label: 'CSV' }] };
  const newer = arrange.post(r.rt, r.t.id, { kind: 'block', sessionId: r.beta.id, handle: 'beta', valid: true, block });
  arrange.setItem(r.rt, r.t.id, newer.id, { at: r.at - 2 * HOUR });
  arrange.setSession(r.rt, r.beta.id, { needs: { kind: 'block', itemId: newer.id, text: 'Which format?' }, state: 'needs' });
  await look(r.rt, r.at);
  assert.equal(r.prompts.length, 1, 'the newer card is asked about');
  assert.match(r.prompts[0], /Which format\?/);
  assert.equal(r.item().answered, undefined, 'the card the person saw stays theirs');
});

test('after three decisions in a row without the person, the stand-in holds the room until they speak', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'Go on.', why: 'Work is left.' }) });
  const ask = (/** @type {number} */ n) => {
    const q = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.alpha.id, handle: 'alpha', text: `Question ${n}?`, asks: true });
    arrange.setItem(r.rt, r.t.id, q.id, { at: r.at + n * MIN });
    arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'mention', itemId: q.id, text: 'asks' }, state: 'needs' });
  };
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  for (let n = 1; n <= 4; n++) {
    ask(n);
    await look(r.rt, r.at + n * MIN + 2 * HOUR);
  }
  assert.deepEqual(
    r.records().map((/** @type {any} */ x) => x.outcome),
    ['messaged', 'messaged', 'messaged', 'held'],
  );
  assert.match(r.records()[3].why, /3 decisions in a row without the person/);
});

test('an answer the card refuses leaves nothing half sent: no notice, no answer, recorded as refused', async () => {
  const r = room({ answer: () => ({ decision: 'answer', selected: ['a', 'b'], why: 'Both.' }) });
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.records()[0].outcome, 'refused');
  assert.equal(r.item().answered, undefined);
  assert.equal(r.inbox().filter((/** @type {any} */ e) => e.text === 'The person’s stand-in').length, 0, 'the agent was told nothing');
  assert.equal(r.lines().length, 0);
});

test('an agent’s question to the person is answered in the room, and its need released', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'CSV first, as you were told.', why: 'Their request said CSV first.' }) });
  const q = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.alpha.id, handle: 'alpha', text: 'Should I do CSV or JSON first?', asks: true });
  arrange.setSession(r.rt, r.alpha.id, {
    needs: { kind: 'mention', itemId: q.id, text: 'asks' },
    state: 'needs',
    asked: [{ itemId: q.id, threadId: r.t.id, for: [] }],
  });
  await look(r.rt, Date.now() + 2 * HOUR);
  assert.equal(r.records()[0].wait, 'question');
  assert.equal(r.records()[0].outcome, 'messaged');
  const told = r.inbox().find((/** @type {any} */ e) => e.source === 'check' && e.text === 'The person’s stand-in');
  assert.match(told.message.text, /CSV first, as you were told\./);
  assert.notEqual(r.rt.store.pending.session(r.alpha.id).needs?.itemId, q.id, 'the question no longer needs the person');
  assert.deepEqual(r.rt.store.pending.session(r.alpha.id).asked ?? [], [], 'nor is it kept as an unread ask');
});

test('a room the person stopped stays stopped: a stalled block of an agent they stopped is held, not nudged', async () => {
  const r = room({ answer: () => ({ decision: 'message', text: 'Go on.', why: 'Work is left.' }) });
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  arrange.setSession(r.rt, r.alpha.id, { needs: null, state: 'idle', stoppedAt: Date.now(), finishedAt: Date.now() - 1000 });
  const steps = [{ id: 's', label: 'Ship', state: 'pending' }];
  arrange.post(r.rt, r.t.id, {
    kind: 'block',
    sessionId: r.alpha.id,
    handle: 'alpha',
    valid: true,
    block: { id: 'p', type: 'progress', version: 1, title: 'Plan', fallback: 'Plan', steps },
  });
  await look(r.rt, Date.now() + 2 * HOUR);
  assert.equal(r.prompts.length, 0);
  assert.equal(r.records()[0].outcome, 'held');
  assert.equal(r.records()[0].why, 'the person stopped this agent');
});

test('the switch is a conversation’s, true or false; a study may shorten the hour to no less than a minute', () => {
  const f = setup();
  assert.equal(setStandIn(f.rt, f.t.id, true).standIn, true);
  assert.throws(() => setStandIn(f.rt, f.t.id, 'yes'), /standIn is true or false/);
  assert.equal(f.rt.store.pending.thread(f.t.id).standIn, true, 'a refused change changes nothing');
  assert.throws(() => setStandIn(f.rt, 'th_none', true), /doesn’t exist/);
  assert.equal(standInAfter({}), HOUR);
  assert.equal(standInAfter({ POSTBOX_STAND_IN_AFTER_MS: '1000' }), MIN);
  assert.equal(standInAfter({ POSTBOX_STAND_IN_AFTER_MS: String(5 * MIN) }), 5 * MIN);
});
