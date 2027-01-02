// The standing-ask reader’s answer, each entry checked alone, the 12 places, a long message in parts, and an outage
// (server/standing-reader.mjs, #2310; designs/architecture/walk-away-uat.md, “What stays in front of agents”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readStanding } from '../server/standing-reader.mjs';
import { add, agent, keptOf, readIn, room, said } from './standing-fake.mjs';

const ASK = 'Record a normal build with the progress bar filling, and put that recording on the page.';
const PROPOSAL = 'Shall I post the benchmark clip? It is ready now.';

test('each entry is checked alone: one that doesn’t hold is ignored, the rest apply, and the cursor moves', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [{ ...said('it_old', 'Keep the build green.'), kept: { as: 'rule', sentence: 'Keep the build green.' } }]);
  add(items, [agent('it_p', PROPOSAL), said('it_ask', `Thanks. ${ASK}`)]);
  const long = `Record a normal build ${'with the bar '.repeat(12)}`.slice(0, 160);
  // Read up to the old one already.
  const read = { id: 'th', kind: 'thread', standingCursor: { itemId: 'it_old', p: 0, upTo: 21 } };
  const { rt, thread } = room(
    items,
    [
      {
        keep: [
          { id: 'it_p', as: 'request', sentence: 'Shall I post the benchmark clip?' },
          { id: 'it_ask', as: 'request', sentence: long },
          { id: 'it_ask', as: 'request', sentence: ASK },
        ],
        drop: [{ id: 'it_old', why: 'done', quote: 'It is ready now.' }],
      },
    ],
    read,
  );
  const r = await readStanding(rt, 'th');
  assert.deepEqual(readIn(rt.prompts[0]), ['it_ask'], 'it reads the person’s new words, not the agent’s');
  assert.ok(rt.prompts[0].includes(PROPOSAL), 'and the agent message they answer');
  assert.deepEqual(
    keptOf(items),
    { it_old: { as: 'rule', sentence: 'Keep the build green.' }, it_ask: { as: 'request', sentence: ASK } },
    'no keep of the agent message, none of a sentence not in the item, and no drop on the agent’s words',
  );
  assert.deepEqual(thread.standingCursor, { itemId: 'it_ask', p: 2, upTo: `Thanks. ${ASK}`.length });
  assert.deepEqual(r, { read: 1, more: false });
  assert.deepEqual(
    rt.spent.map((e) => [e.kind, e.costUsd]),
    [['reader', 0.002]],
    'its cost has an entry of its own',
  );
  assert.deepEqual(await readStanding(rt, 'th'), { read: 0, more: false }, 'nothing new, no call');
  assert.equal(rt.prompts.length, 1);
});

test('a sentence matches whatever its case, quotation marks and spacing, but only as whole words', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_a', 'Don’t  post the “benchmark” clip.'), said('it_b', 'Go on with the rest.')]);
  const { rt } = room(items, [
    {
      keep: [
        { id: 'it_a', as: 'rejection', sentence: 'don\'t post the "benchmark" clip.' },
        { id: 'it_b', as: 'request', sentence: 'n with the res' },
      ],
    },
  ]);
  await readStanding(rt, 'th');
  assert.deepEqual(Object.keys(keptOf(items)), ['it_a']);
});

/** 12 kept, oldest first: a rule, then 10 requests, then a rejection. */
function twelve() {
  const items = /** @type {any[]} */ ([]);
  const kinds = ['rule', ...Array(10).fill('request'), 'rejection'];
  add(
    items,
    kinds.map((as, i) => ({ ...said(`it_k${i}`, `Item ${i} says this.`), kept: { as, sentence: `Item ${i} says this.` } })),
  );
  return items;
}

test('with 12 kept, a room drop without a quote applies, and a rule’s isn’t while a request is kept', async () => {
  const items = twelve();
  add(items, [said('it_new', 'Also write the release note.')]);
  const { rt } = room(items, [
    {
      keep: [{ id: 'it_new', as: 'request', sentence: 'Also write the release note.' }],
      drop: [
        { id: 'it_k0', why: 'room' },
        { id: 'it_k5', why: 'room' },
      ],
    },
  ]);
  await readStanding(rt, 'th');
  const kept = Object.keys(keptOf(items));
  assert.equal(kept.length, 12);
  assert.ok(kept.includes('it_k0'), 'the rule stays: a request can go first');
  assert.ok(!kept.includes('it_k5') && kept.includes('it_new'), 'the request it gave up goes, the new one stays');
  assert.match(rt.prompts[0], /At most 12 places\./, 'the reader is told its places');
});

test('an answer that leaves 13 isn’t refused: Postbox drops the oldest request, and the next call reads only newer words', async () => {
  const items = twelve();
  add(items, [said('it_new', 'Never force-push to main.')]);
  const { rt, thread } = room(items, [{ keep: [{ id: 'it_new', as: 'rule', sentence: 'Never force-push to main.' }] }, { keep: [] }]);
  await readStanding(rt, 'th');
  const kept = Object.keys(keptOf(items));
  assert.equal(kept.length, 12);
  assert.ok(!kept.includes('it_k1'), 'the oldest request goes');
  assert.ok(
    ['it_k0', 'it_k11', 'it_new'].every((id) => kept.includes(id)),
    'rules and rejections stay',
  );
  assert.equal(thread.standingCursor.itemId, 'it_new', 'the cursor moved');
  add(items, [said('it_after', 'How is it going?')]);
  await readStanding(rt, 'th');
  assert.deepEqual(readIn(rt.prompts[1]), ['it_after'], 'so the same words aren’t read again');
});

test('a call that fails, or answers with no JSON, keeps the set and the cursor; the next reads what it missed, in two calls past 5,000', async () => {
  const items = /** @type {any[]} */ ([]);
  const words = (/** @type {number} */ i) => `Message ${i}. ${'Please keep going with the work. '.repeat(50)}`; // about 1,660
  add(items, [said('it_0', ASK)]);
  const { rt, thread } = room(items, [{ keep: [{ id: 'it_0', as: 'request', sentence: ASK }] }, null, 'I can’t tell.', { keep: [] }]);
  await readStanding(rt, 'th');
  const cursor = { ...thread.standingCursor };
  add(
    items,
    [1, 2, 3, 4].map((i) => said(`it_${i}`, words(i))),
  );
  assert.deepEqual(await readStanding(rt, 'th'), { read: 0, more: false, failed: true });
  assert.deepEqual(await readStanding(rt, 'th'), { read: 0, more: false, failed: true }, 'no JSON is no answer');
  assert.deepEqual(thread.standingCursor, cursor);
  assert.deepEqual(Object.keys(keptOf(items)), ['it_0']);
  assert.deepEqual(rt.prompts.slice(1).map(readIn), [
    ['it_1', 'it_2', 'it_3'],
    ['it_1', 'it_2', 'it_3'],
  ]);
  // A restart: the same items and thread, read afresh.
  const again = room(
    items.map((it) => ({ ...it })),
    [{ keep: [] }],
    thread,
  );
  assert.deepEqual(await readStanding(again.rt, 'th'), { read: 3, more: true });
  assert.deepEqual(await readStanding(again.rt, 'th'), { read: 1, more: false });
  assert.deepEqual(again.rt.prompts.map(readIn), [['it_1', 'it_2', 'it_3'], ['it_4']], 'two calls, from the cursor');
  assert.deepEqual(Object.keys(keptOf(again.rt.store.items())), ['it_0'], 'the set survives');
});

test('a long message is read in parts that end where a sentence does, nothing cut, and its last sentence is kept', async () => {
  const last = 'Then put the recording on the page.';
  const text = `${Array.from({ length: 380 }, (_, i) => `Line ${String(i).padStart(3, '0')} of the notes is here.`).join(' ')} ${last}`;
  assert.ok(text.length > 10_000 && text.length <= 12_000, `${text.length} characters`);
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_long', text)]);
  const { rt, thread } = room(items, [{ keep: [] }, { keep: [] }, { keep: [{ id: 'it_long', as: 'request', sentence: last }] }]);
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await readStanding(rt, 'th'));
  assert.deepEqual(
    results.map((r) => r.read),
    [1, 1, 1, 0],
    'three calls, then nothing left',
  );
  const parts = rt.prompts.map((p) => p.slice(p.indexOf('\n', p.lastIndexOf('<said-')) + 1, p.lastIndexOf('\n</said-')).replace(/^\[it_long\][^\n]*\n/, ''));
  assert.equal(parts.join(''), text, 'every part, in order, is the message');
  assert.ok(
    parts.slice(0, 2).every((p) => p.length <= 5_000 && p.endsWith('here.')),
    'each ends where a sentence does',
  );
  assert.deepEqual(keptOf(items), { it_long: { as: 'request', sentence: last } });
  assert.equal(thread.standingCursor.upTo, text.length);
});

test('a room drop is ignored while the kept set is within its places', async () => {
  const items = /** @type {any[]} */ ([]);
  add(
    items,
    [0, 1, 2, 3, 4].map((i) => ({ ...said(`it_k${i}`, `Item ${i} says this.`), kept: { as: 'request', sentence: `Item ${i} says this.` } })),
  );
  add(items, [said('it_new', 'How is it going?')]);
  const { rt } = room(items, [{ drop: [{ id: 'it_k2', why: 'room' }] }]);
  await readStanding(rt, 'th');
  assert.deepEqual(Object.keys(keptOf(items)), ['it_k0', 'it_k1', 'it_k2', 'it_k3', 'it_k4'], '5 kept of 12 places: nothing needs the room');
});

test('an answer that comes after the store changed epoch is not applied, and the cursor stays', async () => {
  const items = /** @type {any[]} */ ([]);
  add(items, [said('it_ask', ASK)]);
  const { rt, thread } = room(items, []);
  rt.standing = async () => {
    rt.store.epoch += 1; // a reload during the call
    return { text: JSON.stringify({ keep: [{ id: 'it_ask', as: 'request', sentence: ASK }] }), costUsd: 0.002 };
  };
  assert.deepEqual(await readStanding(rt, 'th'), { read: 0, more: false, failed: true });
  assert.deepEqual(keptOf(items), {}, 'nothing kept');
  assert.equal(thread.standingCursor, undefined, 'the cursor didn’t move');
});

test('a thread with no cursor is read from the first of the person’s newest 20 items, not its whole history', async () => {
  const items = /** @type {any[]} */ ([]);
  add(
    items,
    Array.from({ length: 50 }, (_, i) => said(`it_${i}`, `Note ${i}: keep going.`)),
  );
  const { rt } = room(items, [{ keep: [] }]);
  assert.deepEqual(await readStanding(rt, 'th'), { read: 20, more: false });
  assert.deepEqual(
    readIn(rt.prompts[0]),
    Array.from({ length: 20 }, (_, i) => `it_${30 + i}`),
  );
});
