// What the person asked for, in a turn a teammate started (server/standing-ask.mjs).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { ASK_CHARS, askedFor, askedText } from '../server/standing-ask.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const ASK =
  'Please write the report of who has waited more than five days, longest first, without the paused customers, and tell me the three I should ring first and why.';

/** A conversation th with these messages of the person’s, newest last, and a topic thread tp off it. @param {any[]} items */
const room = (items) => ({
  store: { items: (/** @type {string} */ id) => (id === 'th' ? items : []) },
  threads: { lineage: (/** @type {string} */ id) => (id === 'tp' ? ['tp', 'th'] : [id]) },
});
const said = (id, text, to = ['developer']) => ({ id, kind: 'user', text, to });
const byAgent = { asked: { message: { kind: 'input', entries: [{ from: 'steward', source: 'mention' }] } }, threadId: 'th' };
const ids = (items, turn = byAgent) => askedFor(room(items), turn).map((m) => m.id);

test('a turn a teammate started carries what the person asked, in their words, from a topic thread too', () => {
  const items = [said('it_1', ASK), { id: 'it_2', kind: 'agent', text: '118 times have no zone.' }];
  assert.deepEqual(askedFor(room(items), byAgent), [{ id: 'it_1', text: ASK, to: ['developer'] }]);
  assert.deepEqual(ids(items, { ...byAgent, threadId: 'tp' }), ['it_1']);
});

const byPerson = (...itemIds) => ({
  ...byAgent,
  asked: { message: { kind: 'input', entries: itemIds.map((itemId) => ({ from: 'you', source: 'person', itemId })) } },
});

test('a turn whose request says what the person wants has it already, and one their “carry on” starts gets the ask', () => {
  assert.deepEqual(ids([said('it_1', ASK)], byPerson('it_1')), []);
  assert.deepEqual(ids([said('it_1', ASK), said('it_2', 'I’m boarding now. Please carry on.')], byPerson('it_2')), ['it_1']);
  assert.deepEqual(ids([said('it_1', ASK)], { ...byAgent, asked: { message: { kind: 'event' } } }), [], 'an answer to a block');
  assert.deepEqual(ids([said('it_1', ASK)], { ...byAgent, asked: { message: { kind: 'input', entries: [{ from: 'you', source: 'answer' }] } } }), []);
});

test('in a topic thread, what the person asked there comes before what they asked in the conversation', () => {
  const there = 'In this thread, please compare the two wordings of the rule and say which one a new colleague would read the right way, and why you think so.';
  const threads = { th: [said('it_1', ASK)], tp: [said('it_t', there)] };
  const rt = {
    store: { items: (/** @type {'th' | 'tp'} */ id) => threads[id] },
    threads: { lineage: (/** @type {string} */ id) => (id === 'tp' ? ['tp', 'th'] : [id]) },
  };
  const idsIn = (threadId, turn = byAgent) => askedFor(rt, { ...turn, threadId }).map((m) => m.id);
  assert.deepEqual(idsIn('tp'), ['it_t']);
  assert.deepEqual(idsIn('th'), ['it_1'], 'and the conversation’s own turns keep theirs');
  threads.tp = [said('it_t', 'Which is better?')];
  assert.deepEqual(idsIn('tp'), ['it_1', 'it_t'], 'a short one there comes with the ask it’s about');
  assert.deepEqual(idsIn('tp', byPerson('it_t')), ['it_1']);
});

test('a short message comes with the one it’s about, a new ask replaces the old one, and a command isn’t one', () => {
  assert.deepEqual(ids([said('it_0', 'x'.repeat(200)), said('it_1', ASK), said('it_2', 'Yes, go on.')]), ['it_1', 'it_2']);
  assert.deepEqual(ids([said('it_1', ASK), said('it_2', `Now something else: ${ASK}`)]), ['it_2']);
  assert.deepEqual(ids([said('it_1', ASK), said('it_2', '/compact')]), ['it_1']);
  assert.deepEqual(ids([1, 2, 3, 4, 5].map((n) => said(`it_${n}`, 'ok'))), ['it_3', 'it_4', 'it_5'], 'a run of short ones stops at three');
  assert.deepEqual(ids([]), []);
});

test('the turn’s facts say it stays the work, name whom it was to, and cut a long one with the id that reads the rest', () => {
  const who = { persona: { handle: 'critic', tools: {} }, handles: ['critic', 'developer'], room: [{ handle: 'developer', role: 'Builds.' }], session: null };
  const facts = turnFacts({ ...who, asked: [{ id: 'it_1', text: ASK, to: ['developer'] }] });
  assert.ok(facts.includes(`[it_1] To developer: ${ASK}`));
  assert.match(facts, /it stays so until it’s done/);
  assert.ok(!turnFacts(who).includes('What the person asked for'));
  const long = askedText([{ id: 'it_9', text: 'y'.repeat(ASK_CHARS + 500), to: [] }]);
  assert.match(long, /To the room: y+… \(read_message \{ id: "it_9" \} has the rest\)/);
  assert.ok(long.length < ASK_CHARS + 600);
});

test('in a real room, the agent a teammate wakes is given what the person asked for, and the person’s own turn isn’t', async () => {
  const { rt, adapter, t } = setup();
  const given = [];
  const note = (words) => async (/** @type {any} */ c) => {
    given.push(c.asked.map((/** @type {any} */ m) => m.text));
    await c.text(words);
  };
  adapter.next.push(note('@beta 118 times have no zone. Which first?'), note('The oldest.'));
  rt.sendMessage(t.id, { text: `@alpha ${ASK}` });
  await settle(rt);
  assert.deepEqual(given.slice(0, 2), [[], [`@alpha ${ASK}`]]);
});

test('every backend’s turn is given it: each passes what its context holds to the turn’s facts', () => {
  const adapters = join(import.meta.dirname, '..', 'server', 'adapters');
  const calls = readdirSync(adapters).flatMap((file) =>
    [...readFileSync(join(adapters, file), 'utf8').matchAll(/ = turnGuide\(message, (\{[^;]*\})\);/g)].map((m) => ({ file, passes: m[1] })),
  );
  assert.deepEqual(calls.map((c) => c.file).sort(), ['antigravity-cli.mjs', 'claude-admit.mjs', 'claude-code.mjs', 'codex.mjs', 'kiro-cli.mjs']);
  for (const { file, passes } of calls) assert.match(passes, /\.\.\.ctx|asked: ctx\.asked/, file);
});
