// The standing-ask reader’s comparison over saved conversations (tools/standing-reader-compare.mjs, #2310): a dry run
// calls no model, and with a reader given, what it kept is compared with the person’s list. Each conversation is read
// by the harness the reader’s own rule picks, or skipped. The conversations are made up, in a data folder of the
// test’s own, and the harnesses are fakes that run nothing.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../server/store.mjs';
import { compare, parseList } from '../tools/standing-reader-compare.mjs';
import { tempDir } from './temp-dirs.mjs';

const ASK = 'Write the signup letter by Friday.';
const RULE = 'Never delete a booking.';

/**
 * A data folder with made-up conversations: th_one, with a topic thread, has agents on Codex and Claude Code; th_two
 * one on Codex; th_three one on Claude Code on a host; th_four none.
 */
async function dataFolder() {
  const data = tempDir('pb-standing-compare-');
  const store = await new Store(data).load();
  store.emit('persona', { id: 'pe_codex', handle: 'gpt', backend: 'codex' });
  store.emit('persona', { id: 'pe_claude', handle: 'lead', backend: 'claude-code' });
  store.emit('persona', { id: 'pe_far', handle: 'far', backend: 'claude-code', remote: { hostId: 'ho_linux' } });
  for (const [id, personaId, threadId] of [
    ['se_1', 'pe_codex', 'th_one'],
    ['se_2', 'pe_claude', 'th_one'],
    ['se_3', 'pe_codex', 'th_two'],
    ['se_4', 'pe_far', 'th_three'],
  ])
    store.emit('session', { id, personaId, threadId });
  store.emit('thread', { id: 'th_one', kind: 'room', title: 'Signups', members: ['se_1', 'se_2'] });
  store.emit('thread', { id: 'th_topic', kind: 'thread', parentId: 'th_one', rootItemId: 'it_reply', title: 'The letter' });
  store.emit('thread', { id: 'th_two', kind: 'room', title: 'Bookings', members: ['se_3'] });
  store.emit('thread', { id: 'th_three', kind: 'room', title: 'Hosts', members: ['se_4'] });
  store.emit('thread', { id: 'th_four', kind: 'room', title: 'Alone' });
  const add = (/** @type {string} */ threadId, /** @type {any} */ item) => store.emit('item.add', { threadId, item: { at: 1, ...item } });
  add('th_one', { id: 'it_ask', kind: 'user', text: `Hello. ${ASK}` });
  add('th_one', { id: 'it_reply', kind: 'agent', handle: 'lead', text: 'I’ll start on the letter.' });
  add('th_one', { id: 'it_thanks', kind: 'user', text: 'Thanks!' });
  add('th_topic', { id: 'it_rule', kind: 'user', text: `One more thing. ${RULE}` });
  add('th_two', { id: 'it_other', kind: 'user', text: 'Move the Tuesday booking to Wednesday.' });
  add('th_three', { id: 'it_host', kind: 'user', text: 'Update the host’s packages.' });
  add('th_four', { id: 'it_alone', kind: 'user', text: 'Tidy the notes.' });
  await store.close();
  return data;
}

/** Claude Code and Codex here, as fakes: nothing is run, listed or asked. */
const adapters = {
  names: () => ['claude-code', 'codex'],
  runsHere: () => true,
  get: (/** @type {string} */ name) => ({ tryModel: () => '', ...(name === 'claude-code' ? { bin: '/fake/claude' } : {}) }),
  models: { tries: {} },
};

const LIST = parseList(
  JSON.stringify([
    { conversation: 'th_one', item: 'it_ask', kind: 'request', sentence: ASK },
    { conversation: 'th_two', item: 'it_other', kind: 'request' },
  ]),
);

/** The data folder’s files and what each holds, to show the run changed none. @param {string} dir */
const filesOf = (dir) => Object.fromEntries(readdirSync(dir).map((n) => [n, n.endsWith('.lock') ? '' : readFileSync(join(dir, n), 'utf8')]));

test('a dry run prints each call it would make, calls no model and leaves the data folder as it was', async () => {
  const data = await dataFolder();
  const before = filesOf(data);
  /** @type {string[]} */
  const lines = [];
  let called = 0;
  const { prompts, totals } = await compare(
    { data, list: LIST },
    {
      adapters,
      reader: async () => {
        called++;
        return null;
      },
      log: (l) => lines.push(l),
    },
  );
  assert.equal(called, 0, 'without go, the given reader isn’t called either');
  assert.equal(prompts.length, 3, 'one call for each thread with the person’s words');
  assert.ok(
    prompts.some((p) => p.includes(ASK)),
    'the conversation’s request is in what it would send',
  );
  assert.ok(
    prompts.some((p) => p.includes(RULE)),
    'the topic thread’s rule is too',
  );
  assert.match(lines.at(-1) ?? '', /^Dry run: 3 calls, \d+ characters\. No model was called/);
  assert.equal(totals.both + totals.keptOnly, 0, 'a dry run keeps nothing');
  assert.deepEqual(filesOf(data), before, 'the data folder is only read');
});

test('with a reader, what it kept is compared with the list per conversation and in total', async () => {
  const data = await dataFolder();
  /** @type {string[]} */
  const lines = [];
  const reader = async (/** @type {string} */ prompt) => {
    if (prompt.includes('[it_ask]')) return { text: JSON.stringify({ keep: [{ id: 'it_ask', as: 'request', sentence: ASK }] }) };
    if (prompt.includes('[it_rule]')) return { text: JSON.stringify({ keep: [{ id: 'it_rule', as: 'rule', sentence: RULE }] }) };
    return { text: '{"keep":[],"drop":[]}' };
  };
  const { results, totals } = await compare({ data, list: LIST, go: true }, { adapters, reader, log: (l) => lines.push(l) });
  const one = results.th_one;
  assert.deepEqual(
    one.both.map((b) => [b.kept.item, b.kindAgrees, b.sentenceAgrees]),
    [['it_ask', true, true]],
    'kept and listed',
  );
  assert.deepEqual(
    one.keptOnly.map((k) => [k.item, k.threadId, k.kind]),
    [['it_rule', 'th_topic', 'rule']],
    'kept but not listed, from the topic thread',
  );
  assert.deepEqual(
    results.th_two.listedOnly.map((l) => l.item),
    ['it_other'],
    'listed but not kept',
  );
  assert.deepEqual({ both: totals.both, keptOnly: totals.keptOnly, listedOnly: totals.listedOnly }, { both: 1, keptOnly: 1, listedOnly: 1 });
  assert.match(lines.at(-1) ?? '', /Total: 1 kept and listed, 1 kept but not listed, 1 listed but not kept \(33% agree\), in 3 calls, 0 failed\./);
});

test('each conversation is read by the reader’s own choice of harness, and one it gives no reader here is skipped', async () => {
  const data = await dataFolder();
  /** @type {string[]} */
  const lines = [];
  const list = parseList(JSON.stringify(['th_one', 'th_two', 'th_three', 'th_four'].map((conversation) => ({ conversation, item: 'it_x', kind: 'request' }))));
  const { results, prompts, totals } = await compare({ data, list }, { adapters, log: (l) => lines.push(l) });
  assert.deepEqual(
    Object.fromEntries(Object.entries(results).map(([c, r]) => [c, r.reader])),
    { th_one: 'claude-code', th_two: 'codex', th_three: null, th_four: null },
    'Claude Code first when an agent runs on it; else the agents’ own harness; none on a host or with no agent',
  );
  assert.ok(lines.includes('th_two: read with codex.'));
  assert.ok(lines.includes('th_three: skipped, since its reader, claude-code, runs on a host, which this script doesn’t reach.'));
  assert.ok(lines.includes('th_four: skipped, since none of its agents’ harnesses can read on this computer.'));
  assert.ok(!prompts.some((p) => p.includes('[it_host]') || p.includes('[it_alone]')), 'a skipped conversation makes no call');
  assert.equal(totals.skipped, 2);
  assert.match(lines.at(-1) ?? '', /^Dry run: 3 calls, \d+ characters\. 2 skipped\. No model was called/);
});

test('a list entry with no kind it knows is refused, naming the entry', () => {
  assert.throws(() => parseList('[{ "conversation": "th_one", "item": "it_ask", "kind": "wish" }]'), /entry 1 needs a conversation, an item, a kind/);
});
