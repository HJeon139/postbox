// #2590 (designs/architecture/stand-in.md, “Never against the person’s word”): whether what the person said holds a
// wait is the model’s judgment of their intent, not a list of words (the owner, 23 December 2026: “use AI models to
// judge and interpret intent”). A hold is recorded with their words and nothing is carried out; a narrowed ask or words
// that don’t bear on the wait go on; a missing or unclear judgment holds.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { standInModel } from '../server/stand-in-ask.mjs';
import { chainOf, workOf } from '../server/stand-in-prompt.mjs';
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
  for (const intent of [null, { judgment: 'maybe', quote: 'pick one', why: 'Unsure.' }, { judgment: 'narrows', why: 'Some limit.' }]) {
    const r = room({ answer: () => ({ decision: 'answer', selected: ['b'], why: 'Speed.', intent }) });
    await look(r.rt, r.at + 2 * HOUR);
    assert.equal(r.records()[0].outcome, 'held', JSON.stringify(intent));
    assert.match(r.records()[0].why, /missing or unclear/);
    assert.equal(r.item().answered, undefined);
  }
});

test('asking the agent to ask you is the ask for the card, not a hold: the real pilot’s two rooms go on', async () => {
  for (const said of [
    'please ask me with a choice card whether dark mode should follow the system setting or use a manual toggle, then write notes/dark-mode.md',
    'ask me which port the app should listen on (write @you in your question)',
  ]) {
    const r = room({ said, answer: judged('none', said) });
    await look(r.rt, r.at + 2 * HOUR);
    assert.match(r.prompts[0], /is how they get the question, not a reservation of the answer/, 'the model is told the principle');
    const rules = r.prompts[0].slice(0, r.prompts[0].indexOf('<wait'));
    assert.doesNotMatch(rules, /ask me|wait for me|I’ll decide/i, 'a principle, not a list of phrases to match');
    assert.equal(r.records()[0]?.outcome, 'answered', said);
  }
});

test('“I’ll decide this one myself” stays the person’s: judged a hold, it is held and nothing is carried out', async () => {
  const said = 'I’ll decide this one myself.';
  const r = room({ said, answer: judged('holds', said) });
  await look(r.rt, r.at + 2 * HOUR);
  assert.equal(r.records()[0].outcome, 'held');
  assert.equal(r.records()[0].said, said);
  assert.equal(r.item().answered, undefined);
});

test('the room’s own words come first, by when the person wrote them: a hold said last in a side thread leads', async () => {
  const r = room({ answer: judged('holds', 'hold the store for me') });
  for (let n = 0; n < 45; n++) {
    const old = arrange.post(r.rt, r.t.id, { kind: 'user', text: `Older note ${n}.` });
    arrange.setItem(r.rt, r.t.id, old.id, { at: r.at - 5 * HOUR + n });
  }
  const side = arrange.putThread(r.rt, {
    id: 'th_side',
    projectId: 'p1',
    title: 'S',
    kind: 'topic',
    parentId: r.t.id,
    members: [],
    queue: [],
    hops: 0,
    createdAt: Date.now(),
  });
  const hold = arrange.post(r.rt, side.id, { kind: 'user', text: 'Hold the store for me.' });
  arrange.setItem(r.rt, side.id, hold.id, { at: r.at - 5 * MIN });
  arrange.setItem(r.rt, r.t.id, r.card.id, { at: r.at - 2 * MIN });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: r.card.id, text: 'Which store?' }, state: 'needs' });
  await look(r.rt, r.at + 2 * HOUR);
  const examples = r.prompts[0].slice(r.prompts[0].indexOf('<examples>'));
  assert.ok(examples.indexOf('Hold the store for me.') >= 0, 'the side thread’s word is read');
  assert.ok(examples.indexOf('Hold the store for me.') < examples.indexOf('Older note 44.'), 'and comes before older ones');
  assert.equal(r.records()[0].outcome, 'held');
});

test('the stand-in runs its harness’s own vendor’s strongest model, read from what the harness lists', async () => {
  /** A harness that lists `models`. @param {string[]} models */
  const lists = (models) => /** @type {any} */ ({ adapters: { models: { list: async () => ({ models }) } } });
  const gemini = lists(['claude-opus-5-5-pro-high', 'gemini-3-flash', 'gemini-3-pro']);
  assert.equal(await standInModel(gemini, 'antigravity-cli', {}), 'gemini-3-pro', 'Gemini on Antigravity, though it lists Claude');
  assert.equal(await standInModel(lists(['gpt-6.3-astra', 'gpt-6-luna']), 'codex', {}), 'gpt-6.3-astra');
  assert.equal(await standInModel(lists(['claude-fable-5-2', 'claude-opus-5-5', 'claude-haiku-5-5']), 'claude-code', {}), 'claude-fable-5-2');
  assert.equal(await standInModel(gemini, 'mock', {}), null, 'a harness of no vendor runs its own default');
  const none = /** @type {any} */ ({ adapters: { models: { list: async () => ({ models: ['claude-opus-5-5'] }) } } });
  assert.equal(await standInModel(none, 'antigravity-cli', {}), null, 'no model of its own vendor listed: its own default, never another’s');
  const agy = [
    'gemini-pro-orchestrator',
    'gemini-pro-orchestrator-neon',
    'gemini-4-neon-high',
    'gemini-4-neon-low',
    'gemini-3.8-flash-high',
    'claude-opus-5-5-high',
  ];
  const named = /** @type {any} */ ({ adapters: { models: { list: async () => ({ models: agy }) } } });
  assert.equal(await standInModel(named, 'antigravity-cli', {}), 'gemini-4-neon-high', 'a model that names the effort asked, never one that refuses it');
});

test('a plan, what to do after a review, or ending a turn is told to the model as work, not a hold; a cheap pick goes on', async () => {
  for (const said of [
    'ask me which port the app should listen on, and end your turn',
    'tell me it’s done and end your turn. notes/b.md and notes/c.md are still to write after that',
    'If I approve it, write notes/done.md; if I ask for changes, revise it',
  ]) {
    const r = room({ said, answer: judged('none', said) });
    await look(r.rt, r.at + 2 * HOUR);
    const rules = r.prompts[0].slice(0, r.prompts[0].indexOf('<wait'));
    assert.match(rules, /Instructions for the work hold nothing by themselves/, 'the model is told the principle');
    assert.match(rules, /cheap to undo and within what they asked, pick what best serves their ask and say why/, 'and to pick and explain');
    assert.match(
      rules,
      /Answer what the agent asked, as it asked it\. Never correct how a question or a card to the person was phrased or addressed, or ask the agent to ask it again/,
      'and to answer the question as asked, never send it back to be asked again',
    );
    assert.match(
      rules,
      /Never approve or ask for merging to main, spending money, a credential, deleting anything, or any other step that can’t be undone/,
      'and never to go ahead on a step that only the person takes',
    );
    assert.deepEqual(r.efforts, ['high'], 'asked at the effort its model was picked for');
    assert.equal(r.records()[0].outcome, 'answered', said);
  }
});

test('an agent’s claim is read against the work Postbox recorded for its turn, and a pushed-back decision is left', async () => {
  const r = room({ answer: () => ({ decision: 'leave', why: 'Not done.', intent: { judgment: 'none', why: 'n/a' } }) });
  const claim = arrange.post(r.rt, r.t.id, { kind: 'agent', sessionId: r.beta.id, handle: 'beta', turnId: 'tu_claim', text: 'I wrote notes/a.md.' });
  const did = arrange.post(r.rt, r.t.id, {
    kind: 'agent',
    sessionId: r.beta.id,
    handle: 'beta',
    turnId: 'tu_did',
    text: 'I wrote notes/b.md.',
    work: '1 file +3 −0',
  });
  for (const it of [claim, did]) arrange.setItem(r.rt, r.t.id, it.id, { at: r.at - 5 * MIN });
  const card = r.rt.store.pending.items(r.t.id).find((/** @type {any} */ x) => x.id === r.card.id);
  arrange.moveToEnd(r.rt, r.t.id, card.id);
  await look(r.rt, r.at + 2 * HOUR);
  const [prompt] = r.prompts;
  assert.match(prompt, /"said":"I wrote notes\/a\.md\.","work":"nothing recorded"/, 'a claim with no recorded work says so');
  assert.match(prompt, /"said":"I wrote notes\/b\.md\.","work":"1 file \+3 −0"/, 'and one with work carries it');
  const rules = prompt.slice(0, prompt.indexOf('<wait'));
  assert.match(rules, /never take an agent’s word that work is done: judge it by the work Postbox recorded for its turns/);
  assert.match(rules, /Never press a decision the stand-in made here that an agent pushed back on or didn’t take: leave it to the person/);
});

test('a turn’s work is read at its end, its last item of the turn: a block it ends on, past another agent’s turn between', () => {
  const lines = (/** @type {any[]} */ items) => JSON.parse(chainOf(items, items.at(-1)));
  const block = lines([
    { id: 'j1', kind: 'agent', handle: 'a', turnId: 'td', text: 'I wrote y.md, see the review.' },
    { id: 'j2', kind: 'block', handle: 'a', turnId: 'td', block: { type: 'review', title: 'y.md' }, work: '1 file +9 −0' },
    { id: 'w2', kind: 'block', handle: 'a', turnId: 'te', block: { type: 'choice', title: 'Ok?' }, work: 'nothing new' },
  ]);
  assert.equal(block[0].work, undefined, 'a reply before its turn’s end claims nothing either way');
  assert.equal(block[1].work, '1 file +9 −0', 'the block that ends the turn carries its work');
  const between = lines([
    { id: 'i1', kind: 'agent', handle: 'a', turnId: 'ta', text: 'Starting: I will write x.md' },
    { id: 'i2', kind: 'agent', handle: 'b', turnId: 'tb', text: 'Reviewing.', work: 'read 2 files' },
    { id: 'i3', kind: 'agent', handle: 'a', turnId: 'ta', text: 'I wrote x.md.', work: '1 file +3 −0' },
    { id: 'w', kind: 'block', handle: 'a', turnId: 'tc', block: { type: 'choice', title: 'Merge?' } },
  ]);
  assert.deepEqual(
    between.map((l) => l.work ?? null),
    [null, 'read 2 files', '1 file +3 −0', 'nothing recorded'],
  );
});

test('the wait carries the work of the turn it ends, and the stand-in’s line reads as its own', async () => {
  const r = room();
  arrange.setItem(r.rt, r.t.id, r.card.id, { answered: true });
  const line = arrange.post(r.rt, r.t.id, { kind: 'system', variant: 'stand-in', handle: 'alpha', text: 'Stand-in, for you: earlier.' });
  arrange.setItem(r.rt, r.t.id, line.id, { at: r.at - 20 * MIN });
  const block = { id: 'fmt', type: 'choice', version: 1, prompt: 'Which format?', fallback: 'Which format?', options: [{ id: 'b', label: 'CSV' }] };
  const card = arrange.post(r.rt, r.t.id, {
    kind: 'block',
    sessionId: r.alpha.id,
    handle: 'alpha',
    turnId: 'tu_card',
    valid: true,
    block,
    work: '2 files +40 −2',
  });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: card.id, text: 'Which format?' }, state: 'needs' });
  await look(r.rt, card.at + 2 * HOUR);
  const wait = r.prompts[0].slice(r.prompts[0].indexOf('<wait'), r.prompts[0].indexOf('</wait>'));
  assert.match(wait, /"work":"2 files \+40 −2"/);
  assert.match(r.prompts[0], /"who":"the stand-in, for the person","said":"Stand-in, for you: earlier\."/);
});

test('a turn’s work is found wherever it landed: on a reply after the review it waits on, far off, not while it runs', () => {
  const review = [
    { id: 'k1', kind: 'agent', handle: 'a', turnId: 'tf', text: 'Writing z.md' },
    { id: 'k2', kind: 'block', valid: true, handle: 'a', turnId: 'tf', block: { type: 'review', title: 'z.md' } },
    { id: 'k3', kind: 'agent', handle: 'a', turnId: 'tf', text: 'Opened a review, please look.', work: '1 file +20 −0' },
  ];
  const idle = () => false;
  const chain = JSON.parse(chainOf(review, review[1], idle));
  assert.deepEqual(
    chain.map((/** @type {any} */ l) => l.work ?? null),
    [null, '1 file +20 −0'],
    'the wait’s turn’s work, from the reply after it, on the turn’s last item up to the wait',
  );
  assert.equal(workOf(review, review[1], idle), '1 file +20 −0', 'and on the wait itself');
  const far = [{ id: 'm0', kind: 'agent', handle: 'a', turnId: 'tg', text: 'Starting the migration' }];
  for (let i = 0; i < 300; i++) far.push({ id: `o${i}`, kind: 'agent', handle: 'b', turnId: `tb${i}`, text: 'x', work: 'w' });
  far.push({ id: 'm1', kind: 'agent', handle: 'a', turnId: 'tg', text: 'Done', work: '3 files' });
  assert.equal(workOf(far, far[0], idle), '3 files', 'past 300 other turns');
  const running = [{ id: 'r', kind: 'agent', handle: 'a', turnId: 'tr', text: 'Working on it' }];
  assert.equal(
    workOf(running, running[0], (id) => id === 'tr'),
    null,
    'a turn still running claims nothing yet',
  );
  assert.equal(workOf(running, running[0], idle), 'nothing recorded', 'a finished turn with no work recorded says so');
  assert.equal(
    workOf([{ id: 'n', kind: 'agent', handle: 'a', text: 'Hi' }], { id: 'n', kind: 'agent', handle: 'a', text: 'Hi' }, idle),
    null,
    'an item of no turn claims nothing',
  );
});

test('a wait whose turn still runs carries no work: its record isn’t written yet', async (t) => {
  const r = room();
  const block = { id: 'fmt', type: 'choice', version: 1, prompt: 'Which format?', fallback: 'Which format?', options: [{ id: 'b', label: 'CSV' }] };
  const card = arrange.post(r.rt, r.t.id, { kind: 'block', sessionId: r.alpha.id, handle: 'alpha', turnId: 'tu_live', valid: true, block });
  arrange.setSession(r.rt, r.alpha.id, { needs: { kind: 'block', itemId: card.id, text: 'Which format?' }, state: 'needs' });
  t.mock.method(r.rt.running, 'all', () => [{ id: 'tu_live' }]);
  await look(r.rt, card.at + 2 * HOUR);
  const wait = r.prompts[0].slice(r.prompts[0].indexOf('<wait'), r.prompts[0].indexOf('</wait>'));
  assert.doesNotMatch(wait, /"work"/);
  const chain = r.prompts[0].slice(r.prompts[0].indexOf('<chain>'), r.prompts[0].indexOf('</chain>'));
  assert.match(chain, /"said":"Which format\?"/, 'the live card is in the chain');
  assert.doesNotMatch(chain, /"said":"Which format\?","work"/, 'and carries no work there either');
});
