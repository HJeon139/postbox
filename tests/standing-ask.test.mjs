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

const OTHER =
  'Please rewrite the landing page so that it’s half as long, keep the three customer quotes, and tell me which sentences you cut and why each could go.';

/** A conversation th with these items, newest last, and a topic thread tp off it. @param {any[]} items @param {any[]} [topic] */
const room = (items, topic = []) => ({
  store: { items: (/** @type {string} */ id) => ({ th: items, tp: topic })[id] ?? [] },
  threads: { lineage: (/** @type {string} */ id) => (id === 'tp' ? ['tp', 'th'] : [id]) },
});
const said = (id, text, to = ['developer']) => ({ id, kind: 'user', text, to });
const batch = (...entries) => ({ asked: { message: { kind: 'input', entries } }, threadId: 'th' });
const by = (from) => batch({ from, source: 'mention', itemId: 'it_m' });
const byPerson = (...itemIds) => batch(...itemIds.map((itemId) => ({ from: 'you', source: 'person', itemId })));
const asksOf = (items, turn, handle, topic) => askedFor(room(items, topic), turn, handle);
const ids = (...args) => asksOf(...args).said.map((m) => m.id);

test('a turn a teammate started carries what the person asked, in their words, from a topic thread too', () => {
  const items = [said('it_1', ASK), { id: 'it_2', kind: 'agent', text: '118 times have no zone.' }];
  assert.deepEqual(asksOf(items, by('steward'), 'developer'), { said: [{ id: 'it_1', text: ASK, to: ['developer'] }], alone: true });
  assert.deepEqual(ids(items, { ...by('developer'), threadId: 'tp' }, 'critic'), ['it_1']);
});

test('a turn whose request says what the person wants has it already, and one their “carry on” starts gets the ask', () => {
  assert.deepEqual(ids([said('it_1', ASK)], byPerson('it_1'), 'developer'), []);
  assert.deepEqual(ids([said('it_1', ASK), said('it_2', 'I’m boarding now. Please carry on.')], byPerson('it_2'), 'developer'), ['it_1']);
  const acted = { asked: { message: { kind: 'event', event: { blockId: 'b', action: 'submit' } } }, threadId: 'th' };
  assert.deepEqual(ids([said('it_1', ASK)], acted, 'developer'), [], 'their answer to a block');
  assert.deepEqual(ids([said('it_1', ASK)], batch({ from: 'you', source: 'answer' }), 'developer'), []);
  assert.deepEqual(
    ids([said('it_1', ASK)], { asked: { message: { kind: 'user', text: OTHER } }, threadId: 'th' }, 'developer'),
    [],
    'words given with no item',
  );
});

test('with a request open with each of two agents, “go on” brings the one to that agent', () => {
  const items = [said('it_x', ASK, ['alpha']), said('it_y', OTHER, ['beta']), said('it_go', 'Go on.', ['alpha'])];
  assert.deepEqual(ids(items, byPerson('it_go'), 'alpha'), ['it_x']);
  assert.equal(asksOf(items, byPerson('it_go'), 'alpha').alone, false, 'and it isn’t called everyone’s');
});

test('with a request open with each of two agents, a turn one starts for the other carries both, each with whom it’s to', () => {
  const items = [said('it_x', ASK, ['alpha']), said('it_y', OTHER, ['beta'])];
  for (const [from, handle] of [
    ['alpha', 'beta'],
    ['beta', 'alpha'],
  ]) {
    const asked = asksOf(items, by(from), handle);
    assert.deepEqual([asked.said.map((m) => m.id), asked.alone], [['it_x', 'it_y'], false], `@${from} to @${handle}`);
  }
});

test('an agent the person never addressed gets its teammate’s request, or each open one when that isn’t known', () => {
  const items = [said('it_x', ASK, ['alpha']), said('it_y', OTHER, ['beta'])];
  assert.deepEqual(ids(items, by('alpha'), 'critic'), ['it_x']);
  assert.deepEqual(ids(items, by('critic'), 'steward'), ['it_x', 'it_y'], 'critic works on one of the two');
  assert.deepEqual(ids(items, by('critic'), 'beta'), ['it_x', 'it_y'], 'and beta’s own may not be it');
  const wake = { asked: { message: { kind: 'wake', note: 'Look again.' } }, threadId: 'th' };
  assert.deepEqual(ids(items, wake, 'alpha'), ['it_x'], 'a wake it scheduled is for its own');
  assert.deepEqual(ids(items, wake, 'critic'), ['it_x', 'it_y']);
});

test('a teammate’s review, and being asked to look again, carry it as a teammate’s message does', () => {
  for (const action of ['review', 'rereview']) {
    const turn = { asked: { message: { kind: 'event', event: { blockId: 'b', action, from: 'beta' } } }, threadId: 'th' };
    assert.deepEqual(ids([said('it_1', ASK, ['alpha'])], turn, 'alpha'), ['it_1'], action);
  }
});

test('a short message comes with the one it’s about, a new ask to the same agent replaces the old one, and a command isn’t one', () => {
  const to = (items) => ids(items, by('steward'), 'developer');
  assert.deepEqual(to([said('it_0', 'x'.repeat(200)), said('it_1', ASK), said('it_2', 'Yes, go on.')]), ['it_1', 'it_2']);
  assert.deepEqual(to([said('it_1', ASK), said('it_2', `Now something else: ${ASK}`)]), ['it_2']);
  assert.deepEqual(to([said('it_1', ASK), said('it_2', '/compact')]), ['it_1']);
  assert.deepEqual(to([said('it_1', ASK), ...[2, 3, 4, 5].map((n) => said(`it_${n}`, 'ok'))]), ['it_1', 'it_2', 'it_3'], 'the ask first, and three in all');
  assert.deepEqual(to([]), []);
  const busy = [said('it_x', ASK, ['alpha']), ...[1, 2, 3].map((n) => said(`it_${n}`, 'ok', ['alpha'])), said('it_y', OTHER, ['beta'])];
  assert.deepEqual(ids(busy, by('beta'), 'alpha'), ['it_x', 'it_1', 'it_y'], 'and no short one takes a request’s place');
});

test('in a topic thread, what the person asked there comes before what they asked in the conversation', () => {
  const turn = { ...by('steward'), threadId: 'tp' };
  const there = [said('it_t', OTHER)];
  assert.deepEqual(ids([said('it_1', ASK)], turn, 'developer', there), ['it_t']);
  assert.deepEqual(ids([said('it_1', ASK)], by('steward'), 'developer', there), ['it_1'], 'and the conversation’s own turns keep theirs');
  const toBeta = asksOf([said('it_1', ASK)], { ...by('beta'), threadId: 'tp' }, 'developer', [said('it_t', OTHER, ['beta'])]);
  assert.deepEqual([toBeta.said.map((m) => m.id), toBeta.alone], [['it_t'], true], 'a teammate’s there too, with nothing of the conversation’s');
  assert.deepEqual(
    ids([said('it_1', ASK)], turn, 'developer', [said('it_t', 'Which is better?')]),
    ['it_1', 'it_t'],
    'a short one there comes with the ask it’s about',
  );
});

test('the turn’s facts say one request is everyone’s only when it’s the one open, and cut a long one with the id that reads the rest', () => {
  const who = { persona: { handle: 'critic', tools: {} }, handles: ['critic', 'developer'], room: [{ handle: 'developer', role: 'Builds.' }], session: null };
  const x = { id: 'it_1', text: ASK, to: ['developer'] };
  const facts = turnFacts({ ...who, asked: { said: [x], alone: true } });
  assert.ok(facts.includes(`[it_1] To developer: ${ASK}`));
  assert.match(facts, /That’s what everyone’s work here is for, and it stays so until it’s done/);
  assert.ok(!turnFacts(who).includes('What the person asked for'));
  for (const list of [[x], [x, { id: 'it_2', text: OTHER, to: ['beta'] }]]) {
    const several = askedText({ said: list, alone: false });
    assert.doesNotMatch(several, /everyone’s work/);
    assert.match(several, /more than one request open.*the others aren’t yours to drop or to take over/);
  }
  const long = askedText({ said: [{ id: 'it_9', text: 'y'.repeat(ASK_CHARS + 500), to: [] }], alone: true });
  assert.match(long, /To the room: y+… \(read_message \{ id: "it_9" \} has the rest\)/);
  assert.ok(long.length < ASK_CHARS + 600);
});

/** A real room whose agents note what each turn’s context carries: [handle, the texts]. */
function noting() {
  const { rt, adapter, t } = setup();
  const given = [];
  const says =
    (/** @type {string} */ words, act = async (/** @type {any} */ _c) => {}) =>
    async (/** @type {any} */ c, /** @type {any} */ _m, /** @type {any} */ se) => {
      given.push([se.handle, c.asked.said.map((/** @type {any} */ m) => m.text)]);
      await act(c);
      await c.text(words);
    };
  return { rt, adapter, t, given, says };
}
const X = `@alpha ${ASK}`;
const Y = `@beta ${OTHER}`;

test('in a real room, the agent a teammate wakes is given what the person asked for, and the person’s own turn isn’t', async () => {
  const { rt, adapter, t, given, says } = noting();
  adapter.next.push(says('@beta 118 times have no zone. Which first?'), says('The oldest.'));
  rt.sendMessage(t.id, { text: X });
  await settle(rt);
  assert.deepEqual(given, [
    ['alpha', []],
    ['beta', [X]],
  ]);
});

test('in a real room with two requests open, “go on” gives each agent its own, and their messages to each other never lose one', async () => {
  const { rt, adapter, t, given, says } = noting();
  adapter.next.push(says('Started.'));
  rt.sendMessage(t.id, { text: X });
  await settle(rt);
  adapter.next.push(says('Started too.'));
  rt.sendMessage(t.id, { text: Y });
  await settle(rt);
  adapter.next.push(says('@beta please check my rollback.'), says('It holds.'), says('Thanks.'));
  rt.sendMessage(t.id, { text: '@alpha go on' });
  await settle(rt);
  assert.deepEqual(given.slice(2, 5), [
    ['alpha', [X]],
    ['beta', [X, Y, '@alpha go on']],
    ['alpha', [X, Y, '@alpha go on']],
  ]);
});

test('in a real room, a review wakes its author with what the person asked for', async () => {
  const { rt, adapter, t, given, says } = noting();
  const show = (c) =>
    c.tools.show_block({ block: { id: 'plan', type: 'review', version: 1, title: 'Plan', fallback: 'The plan', format: 'markdown', content: '# Plan' } });
  const review = (c) => c.tools.review_block({ blockId: 'plan', verdict: 'request_changes', comments: [{ line: 1, text: 'Say what it’s for.' }] });
  adapter.next.push(says('@beta please review the plan.', show), says('Asked for one change.', review), says('Revised.'));
  rt.sendMessage(t.id, { text: X });
  await settle(rt);
  assert.deepEqual(given[2], ['alpha', [X]]);
});

test('every backend’s turn is given it: each passes what its context holds to the turn’s facts', () => {
  const adapters = join(import.meta.dirname, '..', 'server', 'adapters');
  const calls = readdirSync(adapters).flatMap((file) =>
    [...readFileSync(join(adapters, file), 'utf8').matchAll(/ = turnGuide\(message, (\{[^;]*\})\);/g)].map((m) => ({ file, passes: m[1] })),
  );
  assert.deepEqual(calls.map((c) => c.file).sort(), [
    'agy-remote.mjs',
    'antigravity-cli.mjs',
    'claude-admit.mjs',
    'claude-code.mjs',
    'codex.mjs',
    'kiro-cli.mjs',
  ]);
  for (const { file, passes } of calls) assert.match(passes, /\.\.\.ctx|asked: ctx\.asked/, file);
});
