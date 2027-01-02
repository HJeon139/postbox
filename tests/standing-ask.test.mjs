// What the person has said, in every turn (server/standing-ask.mjs).

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { turnFacts } from '../server/adapters/guide.mjs';
import { ASK_CHARS, askedFor, askedText, SECTION_CHARS } from '../server/standing-ask.mjs';
import { settle, setup } from './side-threads-fixture.mjs';

const ASK =
  'Please write the report of who has waited more than five days, longest first, without the paused customers, and tell me the three I should ring first and why.';

const OTHER =
  'Please rewrite the landing page so that it’s half as long, keep the three customer quotes, and tell me which sentences you cut and why each could go.';

/**
 * A conversation th with these items, newest last, and a topic thread tp off it, whose agents have answered all but the
 * `open` ones. @param {any[]} items @param {any[]} [topic] @param {string[]} [open] @param {string[]} [here]  its agents
 */
function room(items, topic = [], open = [], here = ['scrum-master', 'builder-b', 'builder-d', 'developer', 'beta']) {
  items.forEach((it, i) => {
    it.at = i;
  });
  const inbox = (/** @type {string} */ id) =>
    items
      .filter((it) => it.to?.includes(id))
      .map((it) => ({ itemId: it.id, at: it.at, state: open.includes(it.id) ? 'taken' : 'delivered', takenBy: `turn_${it.id}` }));
  return {
    store: { items: (/** @type {string} */ id) => ({ th: items, tp: topic })[id] ?? [] },
    threads: { lineage: (/** @type {string} */ id) => (id === 'tp' ? ['tp', 'th'] : [id]) },
    sessions: { in: () => here.map((handle) => ({ id: handle, handle, state: 'idle' })) },
    delivery: { inbox },
  };
}
const said = (id, text, to = ['developer']) => ({ id, kind: 'user', text, to });
const turnOf = (entries, threadId = 'th') => ({ asked: { message: { kind: 'input', entries } }, threadId });
const byTeammate = (threadId) => turnOf([{ from: 'steward', source: 'mention', itemId: 'it_m' }], threadId);
const byPerson = (...itemIds) => turnOf(itemIds.map((itemId) => ({ from: 'you', source: 'person', itemId })));
const textOf = (items, turn, topic) => askedText(askedFor(room(items, topic), turn));
/** The ids a section names, in its order. @param {string} text */
const idsIn = (text) => [...text.matchAll(/^\[(\w+)\] To /gm)].map((m) => m[1]);

test('every turn carries what the person has said, whoever started it and whoever each message was to', () => {
  const items = [said('it_1', ASK), { id: 'it_2', kind: 'agent', text: '118 times have no zone.' }, said('it_3', OTHER, ['beta']), said('it_4', 'Go on.', [])];
  assert.deepEqual(idsIn(textOf(items, byTeammate())), ['it_1', 'it_3', 'it_4']);
  assert.match(textOf(items, byTeammate()), /\[it_3\] To beta, answered: Please rewrite[\s\S]*\[it_4\] To the room: Go on\./);
  const wake = { asked: { message: { kind: 'wake', note: 'Look again.' } }, threadId: 'th' };
  assert.deepEqual(idsIn(textOf(items, wake)), ['it_1', 'it_3', 'it_4']);
});

test('#2310 the room of 16 December: an instruction to go on is there, after the older one to park that went to another agent', () => {
  const items = [
    said('it_goal', 'Please run the burndown with everyone here.', ['scrum-master']),
    said('it_park', 'Quota is short: finish the open PRs, start nothing new, park #2096.', ['scrum-master']),
    said('it_go', 'You’re on GPT again: go on with #2096.', ['builder-b']),
    said('it_last', 'Withdraw the #2096 review.', ['builder-b', 'builder-d']),
  ];
  const text = textOf(items, byTeammate());
  assert.deepEqual(idsIn(text), ['it_goal', 'it_park', 'it_go', 'it_last']);
  assert.match(text, /\[it_go\] To builder-b, answered: You’re on GPT again: go on with #2096\./);
  assert.match(text, /Where two disagree, the later one counts\./);
});

test('a message says it was answered once no agent’s turn holds it, and one to the room never does', () => {
  const items = [said('it_1', ASK), said('it_2', OTHER, ['beta']), said('it_3', 'Go on.', [])];
  const text = askedText(askedFor(room(items, [], ['it_2']), byTeammate()));
  assert.match(text, /^\[it_1\] To developer, answered: /m);
  assert.match(text, /^\[it_2\] To beta: /m);
  assert.match(text, /^\[it_3\] To the room: /m);
});

test('a job isn’t answered unless each agent it’s to is here and its turn on it ended well, so no one is told to leave it', () => {
  const items = [said('it_1', OTHER, ['beta']), said('it_2', ASK, ['developer', 'beta'])];
  const marked = (/** @type {any} */ rt) => askedFor(rt, byTeammate()).said.map((m) => m.answered);
  assert.deepEqual(marked(room(items)), [true, true]);
  assert.deepEqual(marked(room(items, [], [], ['developer'])), [false, false], '@beta has left');
  assert.deepEqual(marked(room(items, [], ['it_2'])), [true, false], 'one still works on it');
  const failed = room(items);
  failed.sessions.in = () => [
    { id: 'developer', handle: 'developer', state: 'idle' },
    { id: 'beta', handle: 'beta', state: 'failed', lastTurnId: 'turn_it_2' },
  ];
  assert.deepEqual(marked(failed), [true, false], 'a turn that failed on it answered nothing');
  const never = room(items);
  never.delivery.inbox = () => [];
  assert.deepEqual(marked(never), [false, false], 'nor did one never given it');
});

test('whether a message was answered is found without reading an agent’s whole inbox', () => {
  let read = 0;
  const items = [said('it_old', OTHER, ['beta'])];
  const rt = room(items, [], [], ['beta']);
  items[0].at = 25_000;
  const inbox = new Proxy(
    Array.from({ length: 50_000 }, (_, i) => ({ itemId: i === 25_000 ? 'it_old' : `it_${i}`, at: i, state: 'delivered', takenBy: 't' })),
    {
      get(list, key) {
        if (/^\d+$/.test(String(key))) read++;
        return Reflect.get(list, key);
      },
    },
  );
  rt.delivery.inbox = () => inbox;
  assert.equal(askedFor(rt, byTeammate()).said[0].answered, true);
  assert.ok(read < 60, `${read} of 50,000 entries read`);
});

test('#2310 a turn the person starts carries what they said before, and not the message it gives anyway', () => {
  const items = [said('it_1', ASK), said('it_2', OTHER), said('it_3', 'And one more thing.')];
  assert.deepEqual(idsIn(textOf(items, byPerson('it_3'))), ['it_1', 'it_2']);
  assert.deepEqual(idsIn(textOf(items, byPerson('it_2', 'it_3'))), ['it_1']);
  assert.equal(textOf([said('it_1', ASK)], byPerson('it_1')), '', 'nothing, on the first');
});

test('#2310 neither later messages nor many to another agent take the goal out of a turn', () => {
  const later = Array.from({ length: 25 }, (_, i) => said(`it_b${i}`, `Benchmark note ${i}.`, ['beta']));
  const text = textOf([said('it_goal', ASK), ...later], byTeammate());
  assert.ok(text.includes(ASK), 'whole, while there’s room');
  const long = Array.from({ length: 12 }, (_, i) => said(`it_l${i}`, `${i} ${OTHER}`));
  const lined = textOf([said('it_goal', ASK), ...long], byTeammate());
  assert.match(lined, /^\[it_goal\] To developer, answered: Please write the report of who has waited/m);
  assert.ok(!lined.includes(ASK), 'a line of it, once there isn’t');
});

test('the newest are whole, each before them is a line on one line, and the rest are counted', () => {
  const items = Array.from({ length: 80 }, (_, i) => said(`it_${i}`, `Message ${i}.\n\n${OTHER}`));
  const text = textOf(items, byTeammate());
  const ids = idsIn(text);
  assert.equal(ids.at(-1), 'it_79');
  assert.deepEqual(
    ids,
    items.slice(-ids.length).map((it) => it.id),
    'the newest, in order, with no gap',
  );
  assert.ok(text.includes(`Message 79.\n\n${OTHER}`), 'the last is whole');
  assert.match(text, /^\[it_\d+\] To developer, answered: Message \d+\. Please rewrite the landing page.*…$/m);
  assert.match(text, new RegExp(`^${80 - ids.length} earlier ones aren’t listed: search_conversation`, 'm'));
  assert.ok(text.length < 5_200, `${text.length} characters, however many there are`);
});

test('a long message is cut with the id that reads the rest, and doesn’t end the list', () => {
  const text = textOf([said('it_1', ASK), said('it_9', 'y'.repeat(ASK_CHARS + 500))], byTeammate());
  assert.match(text, /To developer, answered: y+… \(read_message \{ id: "it_9" \} has the rest\)/);
  assert.deepEqual(idsIn(text), ['it_1', 'it_9']);
});

test('in a topic thread, the conversation’s messages come before the thread’s own, and a command isn’t one', () => {
  const items = [said('it_1', ASK), said('it_2', '/compact')];
  assert.deepEqual(idsIn(textOf(items, byTeammate('tp'), [said('it_t', OTHER)])), ['it_1', 'it_t']);
  assert.deepEqual(idsIn(textOf(items, byTeammate(), [said('it_t', OTHER)])), ['it_1'], 'and the conversation’s own turns don’t have the thread’s');
});

test('a message the person removed before it was read is given to no agent, and one removed for an agent isn’t given to it', () => {
  const items = [said('it_1', ASK), { ...said('it_2', OTHER), removed: { at: 1 } }, { ...said('it_3', 'Go on.'), removedFor: ['se_a'] }];
  const ids = (/** @type {string} */ sessionId) => idsIn(textOf(items, { ...byTeammate(), sessionId }));
  assert.deepEqual(ids('se_a'), ['it_1']);
  assert.deepEqual(ids('se_b'), ['it_1', 'it_3']);
});

test('what a turn carries costs the same however much the person has said, and stays within its bound with 12 kept', () => {
  let read = 0;
  // 12 kept, each its longest: a 160-character sentence, a 40-character “To” and “rejection” (#2310).
  const to = ['h'.repeat(24), 'k'.repeat(11)];
  const sentence = (/** @type {number} */ i) => `Never ship ${i}: ${'x'.repeat(160)}`.slice(0, 160);
  const kept = (/** @type {number} */ i) => ({ ...said(`it_${i}`, sentence(i), to), kept: { as: 'rejection', sentence: sentence(i) } });
  const many = new Proxy(
    Array.from({ length: 50_000 }, (_, i) => (i % 4_000 === 7 ? kept(i) : said(`it_${i}`, `Note ${i}.`))),
    {
      get(list, key) {
        if (/^\d+$/.test(String(key))) read++;
        return Reflect.get(list, key);
      },
    },
  );
  const rt = room([]);
  rt.store.items = () => many;
  askedText(askedFor(rt, byTeammate()));
  read = 0;
  const text = askedText(askedFor(rt, byTeammate()));
  assert.ok(read < 1_000, `a second turn read ${read} of 50,000`);
  assert.equal([...text.matchAll(/^\[it_\d+\] To h{24} and k{11}, rejection: Never ship/gm)].length, 12, 'each of the 12 kept, whole');
  assert.ok(text.length <= SECTION_CHARS, `${text.length} characters, within ${SECTION_CHARS}`);
});

test('the turn’s facts have the section last, and say what the list is and isn’t', () => {
  const who = { persona: { handle: 'critic', tools: {} }, handles: ['critic', 'developer'], room: [{ handle: 'developer', role: 'Builds.' }], session: null };
  const facts = turnFacts({ ...who, asked: { said: [{ id: 'it_1', text: ASK, to: ['developer'] }], left: 0 } });
  assert.ok(facts.includes(`[it_1] To developer: ${ASK}`));
  assert.match(facts, /a job or a rule holds until it’s done or a later message changes it/);
  assert.match(facts, /before the last report\.$/);
  assert.ok(!turnFacts(who).includes('What the person has said here'));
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

test('in a real room with two requests open, “go on” comes with both, each with whom it’s to, and messages between agents never lose one', async () => {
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
    ['alpha', [X, Y]],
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
    'codex-start.mjs',
    'kiro-cli.mjs',
  ]);
  for (const { file, passes } of calls) assert.match(passes, /\.\.\.ctx|asked: ctx\.asked/, file);
});

test('in a real room, what an agent has answered says so to the next one, and what it’s still on doesn’t', async () => {
  const { rt, adapter, t } = setup();
  /** @type {boolean[][]} */
  const marks = [];
  const notes = async (/** @type {any} */ c) => {
    marks.push(c.asked.said.map((/** @type {any} */ m) => m.answered));
    await c.text('Done.');
  };
  adapter.next.push(notes);
  rt.sendMessage(t.id, { text: X });
  await settle(rt);
  adapter.next.push(async (c) => c.text('@beta please check it.'), notes);
  rt.sendMessage(t.id, { text: '@alpha and one more thing' });
  await settle(rt);
  assert.deepEqual(marks.at(-1), [true, true]);
});
