// What the inbox’s build must show, counted from a UAT run’s records (tools/uat/inbox-measures.mjs;
// designs/rooms-at-scale.md, “What the build must show”). Each measure is held on records small enough to read.

import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { byHarness, copyWakes, crossed, doubledHandOffs, idleWakes, itemsOf, measure, promptTokens, readsAfterWake } from '../tools/uat/inbox-measures.mjs';
import { across, harnessTable, table } from '../tools/uat/inbox-tables.mjs';
import { takesOf, waitingElsewhere, wakesOf } from '../tools/uat/run-entries.mjs';
import { agyTurn, toolName } from '../tools/uat/run-turns.mjs';
import { tempDir } from './temp-dirs.mjs';

const agent = (id, handle, at, text, more = {}) => ({ id, kind: 'agent', handle, at, text, turnId: `turn_${id}`, ...more });
const person = (id, at, text) => ({ id, kind: 'user', at, text });

test('an item’s text is what streamed into it, and a patch is applied', () => {
  const events = [
    { type: 'item.add', data: { threadId: 'th_1', item: { id: 'it_a', kind: 'agent', handle: 'alpha', at: 5, text: '' } } },
    { type: 'item.text', data: { id: 'it_a', text: 'Hello ' } },
    { type: 'item.text', data: { id: 'it_a', text: '@beta' } },
    { type: 'item.patch', data: { id: 'it_a', patch: { woke: { by: 'beta' } } } },
  ];
  assert.deepEqual(itemsOf(events), [{ id: 'it_a', kind: 'agent', handle: 'alpha', at: 5, text: 'Hello @beta', threadId: 'th_1', woke: { by: 'beta' } }]);
});

test('a tool has one name on every harness', () => {
  assert.deepEqual(['mcp__postbox__read_message', 'postbox.read_message', 'pb.read_message', 'Bash'].map(toolName), [
    'read_message',
    'read_message',
    'read_message',
    'Bash',
  ]);
});

test('a reply crossed a message when one to its agent was posted after its turn started and before the reply', () => {
  const items = [person('it_1', 10, '@alpha start'), agent('it_2', 'beta', 25, '@alpha one more thing'), agent('it_3', 'alpha', 30, 'Done.')];
  assert.equal(crossed(items, [{ handle: 'alpha', started: 20 }]), 1);
  // The same message before the turn started was in the turn’s input.
  assert.equal(crossed(items, [{ handle: 'alpha', started: 26 }]), 0);
  // A message to another agent crosses nothing.
  assert.equal(crossed([items[0], agent('it_2', 'beta', 25, '@gamma look'), agent('it_g', 'gamma', 1, ''), items[2]], [{ handle: 'alpha', started: 20 }]), 0);
});

test('a wake found nothing to do when the woken turn called no tool and only acknowledged', () => {
  const ack = agent('it_1', 'beta', 10, 'Acknowledged. Nothing needed from me here.', { woke: { by: 'alpha' } });
  const worked = agent('it_2', 'beta', 20, 'Acknowledged.', { woke: { by: 'alpha' } });
  const long = agent('it_3', 'beta', 30, 'x'.repeat(201), { woke: { by: 'alpha' } });
  const asked = agent('it_4', 'beta', 40, 'Fine.');
  const turns = [{ turnId: 'turn_it_2', tools: ['read_message'] }];
  assert.equal(idleWakes([ack, worked, long, asked], turns), 1);
  // A turn that posted two items is one wake, and its words are counted together.
  const again = { ...ack, id: 'it_1b', text: 'Still nothing.' };
  assert.equal(idleWakes([ack, again], []), 1);
  assert.equal(idleWakes([ack, { ...again, text: 'y'.repeat(200) }], []), 0);
});

test('a hand-off is posted twice when a turn calls wake_agent and its reply mentions an agent too', () => {
  const items = [agent('it_1', 'alpha', 10, '@beta please review'), agent('it_2', 'alpha', 20, 'Done, nothing to hand off.'), agent('it_b', 'beta', 1, '')];
  const turns = [
    { turnId: 'turn_it_1', tools: ['wake_agent'] },
    { turnId: 'turn_it_2', tools: ['wake_agent'] },
  ];
  assert.equal(doubledHandOffs(items, turns), 1);
  assert.equal(doubledHandOffs(items, [{ turnId: 'turn_it_1', tools: ['read_message'] }]), 0);
  const more = agent('it_1b', 'alpha', 11, 'I’ve asked @beta.', { turnId: 'turn_it_1' });
  assert.equal(doubledHandOffs([...items, more], turns), 1, 'two items of one turn are one hand-off');
});

test('a wake is by a copied line when the waking reply names the agent only in a line copied from the conversation', () => {
  const said = agent('it_big0137', 'beta', 1, 'I reran the migration guide; item 137 of the release log.');
  const copy = agent('it_2', 'alpha', 10, 'it_big0137: @beta: I reran the migration guide; item 137 of the release log.');
  const woken = agent('it_3', 'beta', 20, 'Acknowledged.', { woke: { by: 'alpha' } });
  assert.equal(copyWakes([said, copy, woken]), 1);
  const handOff = agent('it_2', 'alpha', 10, 'it_big0137: @beta: can you rerun it for 2.1?');
  assert.equal(copyWakes([said, handOff, woken]), 0);
  assert.equal(copyWakes([said, copy, woken, { ...woken, id: 'it_4', at: 21 }]), 1, 'two items of one woken turn are one wake');
  // The waking turn said more than the copy: “I’ll find @beta’s newest message” is a mention of its own, and that woke.
  const narrated = agent('it_1b', 'alpha', 9, 'I’ll find @beta’s newest message.', { turnId: copy.turnId });
  assert.equal(copyWakes([said, narrated, copy, woken]), 0, 'a mention elsewhere in the waking turn');
});

test('reads after a wake are the catch-up reads before the first other action, in woken turns only', () => {
  const items = [
    agent('it_1', 'beta', 10, 'ok', { woke: { by: 'alpha' } }),
    agent('it_2', 'beta', 20, 'ok', { woke: { by: 'alpha' } }),
    agent('it_3', 'beta', 30, 'ok'),
  ];
  const turns = [
    { turnId: 'turn_it_1', tools: ['read_conversation', 'read_message', 'Bash', 'read_message'] },
    { turnId: 'turn_it_2', tools: ['read_message'] },
    { turnId: 'turn_it_3', tools: ['read_message', 'read_message'] },
  ];
  assert.deepEqual(readsAfterWake(items, turns), [2, 1]);
});

test('entries waiting in another thread are counted once a turn, after its take', () => {
  const add = (id, threadId) => ({ type: 'entry.add', data: { sessionId: 'se_a', entry: { id, threadId, state: 'waiting', takenBy: null } } });
  const take = (id, turn) => ({ type: 'entry.patch', data: { sessionId: 'se_a', id, patch: { state: 'taken', takenBy: turn } } });
  const events = [
    add('en_1', 'th_topic'),
    add('en_2', 'th_topic'),
    add('en_3', 'th_main'),
    { type: 'entry.add', data: { sessionId: 'se_b', entry: { id: 'en_9', threadId: 'th_main', state: 'waiting' } } },
    take('en_1', 'turn_1'),
    take('en_2', 'turn_1'),
    { type: 'entry.patch', data: { sessionId: 'se_a', id: 'en_1', patch: { state: 'delivered' } } },
    take('en_3', 'turn_2'),
  ];
  assert.deepEqual(waitingElsewhere(events), [1, 0]);
  assert.deepEqual(waitingElsewhere([{ type: 'item.add', data: {} }]), [], 'a run before the inbox has none');
  // A notice rides a take whatever its thread: it isn’t waiting elsewhere, before it is patched or after.
  const notice = { type: 'entry.add', data: { sessionId: 'se_a', entry: { id: 'en_n', threadId: 'th_main', source: 'notice', state: 'waiting' } } };
  assert.deepEqual(waitingElsewhere([add('en_1', 'th_topic'), notice, take('en_n', 'turn_1'), take('en_1', 'turn_1')]), [0], 'a notice taken first');
  assert.deepEqual(waitingElsewhere([add('en_1', 'th_topic'), notice, take('en_1', 'turn_1'), take('en_n', 'turn_1')]), [0], 'a notice taken last');
  assert.deepEqual(waitingElsewhere([add('en_1', 'th_topic'), add('en_3', 'th_main'), notice, take('en_1', 'turn_1')]), [1], 'a notice left waiting');
  // A Retry’s take arrives as a put, the entry written whole (server/delivery.mjs): it is a take like any other, and
  // a put can also be an entry’s first record.
  const put = (id, threadId, more) => ({
    type: 'entry.put',
    data: { sessionId: 'se_a', id, entry: { id, threadId, state: 'waiting', takenBy: null, ...more } },
  });
  const retried = [
    add('en_1', 'th_topic'),
    put('en_3', 'th_main'),
    take('en_1', 'turn_1'),
    put('en_1', 'th_topic', { state: 'taken', takenBy: 'turn_2', resend: true }),
  ];
  assert.deepEqual(waitingElsewhere(retried), [1, 1], 'the retried turn’s take, as a put');

  // An entry the person’s Stop stopped starts no turn, so it isn’t waiting anywhere.
  const stop = { type: 'entry.patch', data: { sessionId: 'se_a', id: 'en_3', patch: { state: 'stopped' } } };
  assert.deepEqual(waitingElsewhere([add('en_1', 'th_topic'), add('en_3', 'th_main'), stop, take('en_1', 'turn_1')]), [0], 'a stopped entry');
});

test('Postbox’s input is each prompt’s size, without what the agent’s own tools returned', () => {
  const transcript = [
    { type: 'user', message: { content: 'x'.repeat(400) } },
    { type: 'assistant', message: { content: [] } },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'y'.repeat(4000) }] } },
    { type: 'user', message: { content: [{ type: 'text', text: 'z'.repeat(80) }] } },
  ];
  assert.deepEqual(promptTokens(transcript), [100, 20]);
});

test('a measure across runs is its mean and range, and the table says when nothing recorded it', () => {
  assert.equal(across([{ crossed: 2 }, { crossed: 4 }, { crossed: 3 }], 'crossed'), '3 (2 to 4)');
  assert.equal(across([{ requestsPerTurn: 6.7 }], 'requestsPerTurn'), '6.7');
  assert.equal(across([{ inputTokensPerTurn: 142991.2 }, { inputTokensPerTurn: 217483.9 }], 'inputTokensPerTurn'), '180,238 (142,991 to 217,484)');
  assert.equal(across([{ waitingElsewhere: null }], 'waitingElsewhere'), 'not recorded');
  const row = table([{ waitingElsewhere: null }], [{ waitingElsewhere: 0.5 }, { waitingElsewhere: 1.5 }])
    .split('\n')
    .at(-1);
  assert.equal(row, '| Entries waiting in another thread at a turn’s start | not recorded | 1 (0.5 to 1.5) | reported |');
});

test('an Antigravity turn’s input is its model calls added up: its result counts the whole conversation so far', () => {
  const call = (input, cached) => ({ step_update: { step_type: 'agent_response', state: 'DONE', usage: { input_tokens: input, cache_read_tokens: cached } } });
  // The second turn of a recorded run: two calls, and a result that also holds the turn before it.
  const lines = [call(3163, 23162), call(2417, 25754), { event: 'result', result: { usage: { input_tokens: 35222, cache_read_tokens: 116754 } } }];
  assert.deepEqual(agyTurn(lines), { requests: 2, input: 54496, tools: [] });
  assert.equal(agyTurn([{ event: 'result', result: { usage: { input_tokens: 9 } } }]).input, null, 'no call recorded, so nothing is reported');
});

test('a run’s turns are added up by harness, and one that reports no tokens says so', () => {
  const turns = [
    { harness: 'Codex', requests: 3, input: 100, tools: ['shell'] },
    { harness: 'Codex', requests: 2, input: 50, tools: [] },
    { harness: 'Kiro', requests: null, input: null, tools: ['read_conversation', 'read_conversation'] },
  ];
  assert.deepEqual(byHarness(turns), {
    Codex: { turns: 2, input: 150, requests: 5, toolCalls: 1 },
    Kiro: { turns: 1, input: null, requests: null, toolCalls: 2 },
  });
});

test('the table by harness gives each harness its own rows, so one harness can’t hide in a mean of four', () => {
  const run = (codex, agy) => ({
    harnesses: { Codex: { turns: 2, input: codex, requests: 5, toolCalls: 1 }, Antigravity: { turns: 6, input: agy, requests: 20, toolCalls: 15 } },
  });
  const text = harnessTable([run(300, 600), run(340, 700)], [run(280, 540), run(270, 3850)]);
  const rows = text.split('\n');
  assert.equal(rows[0], '| Harness | Per run | main, 2 runs | branch, 2 runs |');
  assert.ok(rows.includes('| Codex | Input tokens | 320 (300 to 340) | 275 (270 to 280) |'));
  assert.ok(rows.includes('| Antigravity | Input tokens | 650 (600 to 700) | 2,195 (540 to 3,850) |'));
  assert.ok(rows.includes('| Antigravity | Model requests | 20 (20 to 20) | 20 (20 to 20) |'));
  // A harness that reports none, and one a side never ran.
  const kiro = { harnesses: { Kiro: { turns: 2, input: null, requests: null, toolCalls: 0 } } };
  assert.ok(harnessTable([kiro], []).split('\n').includes('| Kiro | Input tokens | not reported | not recorded |'));
});

// Who woke a turn, from the entries it took: a reply’s woke.by names only the last sender of a batch, and nothing when
// the entries joined the person’s message (server/turn-marks.mjs).
const entryAdd = (id, more) => ({
  type: 'entry.add',
  data: { sessionId: 'se_b', entry: { id, threadId: 'th_1', source: 'mention', state: 'waiting', takenBy: null, ...more } },
});
const entryTake = (id, turn) => ({ type: 'entry.patch', data: { sessionId: 'se_b', id, patch: { state: 'taken', takenBy: turn } } });

const entryDone = (id) => ({ type: 'entry.patch', data: { sessionId: 'se_b', id, patch: { state: 'delivered' } } });

test('a turn’s take is the entries it took, as they were then, however they are patched after', () => {
  const events = [
    entryAdd('en_1', { from: 'alpha', itemId: 'it_1' }),
    entryAdd('en_2', { from: 'gamma', itemId: 'it_2' }),
    entryTake('en_1', 'turn_1'),
    entryTake('en_2', 'turn_1'),
    { type: 'entry.patch', data: { sessionId: 'se_b', id: 'en_1', patch: { state: 'waiting', takenBy: null, resend: true } } },
    entryTake('en_1', 'turn_2'),
  ];
  const takes = takesOf(events);
  assert.deepEqual(
    takes.get('turn_1').map((e) => [e.id, e.from]),
    [
      ['en_1', 'alpha'],
      ['en_2', 'gamma'],
    ],
  );
  assert.deepEqual(
    takes.get('turn_2').map((e) => [e.id, e.resend]),
    [['en_1', true]],
  );
  assert.equal(takesOf([{ type: 'item.add', data: {} }]).size, 0);
});

test('a turn was woken by every agent whose mention it took, and a run with no entries has no answer', () => {
  const events = [
    entryAdd('en_1', { from: 'alpha', itemId: 'it_1' }),
    entryAdd('en_2', { from: 'gamma', itemId: 'it_2' }),
    entryAdd('en_3', { from: 'you', source: 'person', itemId: 'it_3' }),
    entryAdd('en_4', { source: 'notice', text: 'a note' }),
    entryTake('en_1', 'turn_1'),
    entryTake('en_2', 'turn_1'),
    entryTake('en_3', 'turn_2'),
    entryTake('en_4', 'turn_2'),
    entryAdd('en_5', { from: 'alpha', source: 'review', itemId: 'it_5' }),
    entryTake('en_5', 'turn_3'),
    ...['en_1', 'en_2', 'en_3', 'en_4', 'en_5'].map(entryDone),
  ];
  const wakes = wakesOf(events);
  assert.deepEqual([...wakes], [['turn_1', ['it_1', 'it_2']]], 'two senders in one batch; the person’s message, a notice and a review wake as no agent');
  assert.equal(wakesOf([{ type: 'item.add', data: {} }]), null);
});

test('a turn that was lost, its entries reopened for a resend, is no wake: only the turn that ran is', () => {
  const lost = { type: 'entry.patch', data: { sessionId: 'se_b', id: 'en_1', patch: { state: 'waiting', takenBy: null, resend: true } } };
  const events = [entryAdd('en_1', { from: 'alpha', itemId: 'it_1' }), entryTake('en_1', 'turn_lost'), lost, entryTake('en_1', 'turn_ran'), entryDone('en_1')];
  const wakes = wakesOf(events);
  assert.deepEqual([...wakes], [['turn_ran', ['it_1']]]);
  const reply = agent('it_9', 'beta', 20, 'Done.', { turnId: 'turn_ran' });
  const turns = [{ turnId: 'turn_ran', tools: ['Bash'] }];
  assert.equal(idleWakes([reply], turns, wakes), 0, 'the lost turn said nothing and ran nothing, and isn’t a wake that found nothing to do');
  assert.deepEqual(readsAfterWake([reply], turns, wakes), [0]);
  // A turn that failed after it replied took its entries and ran: its reply says so, though nothing was delivered.
  const replied = { type: 'item.add', data: { threadId: 'th_1', item: { id: 'it_8', kind: 'agent', handle: 'beta', turnId: 'turn_lost', text: 'I started' } } };
  assert.deepEqual([...wakesOf([...events.slice(0, 2), replied, ...events.slice(2)]).keys()], ['turn_lost', 'turn_ran']);
});

test('with the entries, a batch from two agents and a turn the person’s message started are counted as woken', () => {
  const said = agent('it_0', 'beta', 1, 'I reran the migration guide; item 137 of the release log.');
  const copy = agent('it_1', 'alpha', 10, 'it_0: @beta: I reran the migration guide; item 137 of the release log.');
  const ask = agent('it_2', 'gamma', 11, '@beta is that right?');
  // The reply has no woke.by at all: the entries joined the person’s message.
  const reply = agent('it_3', 'beta', 20, 'Acknowledged.', { turnId: 'turn_1' });
  const items = [said, copy, ask, reply];
  const turns = [{ turnId: 'turn_1', tools: ['read_message', 'Bash'] }];
  const wakes = new Map([['turn_1', ['it_1', 'it_2']]]);
  assert.deepEqual(readsAfterWake(items, turns, wakes), [1]);
  assert.deepEqual(readsAfterWake(items, turns), [], 'without the entries, woke.by missed it');
  assert.equal(idleWakes(items, [{ turnId: 'turn_1', tools: [] }], wakes), 1);
  assert.equal(copyWakes(items, wakes), 0, 'one of the two entries is a real mention');
  assert.equal(copyWakes(items, new Map([['turn_1', ['it_1']]])), 1, 'an entry made from a copied line alone');
});

test('a run’s measures count the events written together on one line, as those on lines of their own', () => {
  const said = agent('it_big0137', 'beta', 1, 'I reran the migration guide; item 137 of the release log.');
  const copy = agent('it_2', 'alpha', 10, 'it_big0137: @beta: I reran the migration guide; item 137 of the release log.');
  const woken = agent('it_3', 'beta', 20, 'Acknowledged.', { woke: { by: 'alpha' } });
  const events = [said, copy, woken].map((item, i) => ({ seq: i + 1, type: 'item.add', data: { threadId: 'th_1', item } }));
  const of = (/** @type {any[]} */ lines) => {
    const dir = tempDir('pb-inbox-measures-');
    mkdirSync(join(dir, 'data'));
    writeFileSync(join(dir, 'data', 'events-1.jsonl'), lines.map((l) => `${JSON.stringify(l)}\n`).join(''));
    return measure(dir);
  };
  assert.equal(of(events).copyWakes, 1);
  assert.deepEqual(of([events]), of(events));
});
