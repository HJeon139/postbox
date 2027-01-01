// #2602: the person’s answer to a review starts no agent’s turn before the event log is synced through it, and none at
// all when that sync fails, since a turn started on it acts on an answer the person may never have given
// (designs/architecture/store.md, “Nothing leaves the process before the sync”; review-threads.md, “The person’s answer
// waits for the log too”).

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answered, closed, idle, logSyncing, sleep, syncedWhenShown } from './review-log-sync-fixture.mjs';

/** The author’s turns begun with the person’s answer. @param {any} s */
const answerTurns = (s) => s.turns.filter((/** @type {any} */ x) => x.handle === 'author' && x.message.event?.action === 'submit').length;

test('#2602 an idle author’s turn starts from the answer only once the event log is synced through it', async () => {
  const s = await idle();
  const before = answerTurns(s);
  /** @type {string[]} */
  const woken = [];
  for (const name of ['entry.waiting', 'entry.held'])
    s.rt.bus.on(name, (/** @type {any} */ { sessionId }) => sessionId === s.se('author').id && woken.push(name));
  const go = s.held();
  const sent = s.answer('And why then?');
  await logSyncing(s);
  await s.settle();
  assert.equal(answerTurns(s), before, 'no turn began with it');
  assert.deepEqual(woken, [], 'its agent wasn’t woken for it');
  assert.equal(s.live(), 0, 'no turn runs');
  assert.equal(s.store.held, 3, 'only the answer’s own emits are held: its patch, its line and its entry');
  go();
  const { saved } = await sent;
  await s.settle();
  assert.equal(answerTurns(s), before + 1, 'the author’s turn began with it once it was heard');
  syncedWhenShown(s, saved);
  await closed(s);
});

test('#2602 an answer whose event log write fails starts no turn, and nothing of one reaches the page or the store', async (t) => {
  t.mock.method(console, 'error', () => {}); // the store says the fault
  const s = await idle();
  const before = answerTurns(s);
  const items = s.store.items(s.t.id).length;
  s.control.fail = 'write';
  await assert.rejects(s.answer('And why then?'), { status: 503 });
  await s.settle();
  assert.equal(answerTurns(s), before, 'no turn began with it');
  assert.equal(s.live(), 0, 'no turn runs');
  assert.deepEqual(s.heard, [], 'nothing of the answer was heard');
  assert.equal(s.store.items(s.t.id).length, items, 'nothing of it, or of a turn on it, is in the conversation');
  await closed(s);
});

test('#2602 a busy author’s turn that ends during the answer’s event log sync starts no turn from the answer until it’s heard', async () => {
  const s = await answered();
  const before = answerTurns(s);
  const go = s.held();
  const sent = s.answer('And why then?');
  await logSyncing(s);
  await s.end('author');
  await sleep(20);
  assert.equal(answerTurns(s), before, 'no turn began with the answer as the author’s turn ended');
  go();
  const { saved } = await sent;
  await s.settle();
  assert.equal(answerTurns(s), before + 1, 'the author’s next turn began with it once it was heard');
  syncedWhenShown(s, saved);
  await closed(s);
});

test('#2602 an agent’s comment decided on an answer whose event log write fails is refused with it, and nothing of either is shown or kept', async (t) => {
  t.mock.method(console, 'error', () => {}); // the store says the fault
  const s = await idle();
  const before = s.review().size;
  /** @type {any[]} */
  const patches = [];
  s.store.subscribe((/** @type {any} */ ev) => ev.type === 'item.patch' && ev.data.id === s.item().id && patches.push(ev));
  // A commit’s sync holds the writer, so the answer’s line is written only once the test has set the write to fail.
  const go = s.held();
  const commit = s.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await logSyncing(s);
  const first = s.answer('Refused?').catch((e) => e);
  for (let i = 0; i < 200 && s.review().size === before; i++) await sleep(5);
  const held = s.review().size;
  assert.ok(held > before, 'the answer is held');
  const theirs = s.tools('critic').review_block({ blockId: 'plan', revision: s.item().revision ?? 1, comments: [{ line: 4, text: 'And the cache?' }] });
  for (let i = 0; i < 200 && s.review().size === held; i++) await sleep(5);
  assert.ok(s.review().size > held, 'the agent’s comment is decided on the answer, and held behind it');
  s.control.fail = 'write';
  go();
  await commit;
  assert.equal((await first).status, 503, 'the answer is refused');
  assert.deepEqual(
    patches.map((ev) => ev.data.patch.review?.size ?? null).filter((n) => n !== null && n > before),
    [],
    'no page heard a size that names the refused bytes',
  );
  assert.ok(!JSON.stringify(patches).includes('Refused?') && !JSON.stringify(patches).includes('And the cache?'), 'nor their words');
  assert.equal(s.store.item(s.t.id, s.item().id).review.size, before, 'what the pages read names neither');
  await s.settle();
  assert.equal(s.turns.filter((/** @type {any} */ x) => JSON.stringify(x.message).includes('And the cache?')).length, 0, 'no turn began with it');
  const r = await theirs;
  assert.deepEqual([r.ok, /can’t write its event log/.test(r.message)], [false, true], `the agent is told its comment wasn’t kept: ${r.message}`);

  s.control.fail = '';
  await s.store.reload();
  assert.deepEqual(await s.said(), ['Why first?'], 'the log holds neither');
  await closed(s);
});

test('#2602 an agent’s comment decided on an answer still waiting for the event log is heard after it, and both are kept', async () => {
  const s = await idle();
  const cache = () => s.turns.filter((/** @type {any} */ x) => JSON.stringify(x.message).includes('And the cache?')).length;
  const go = s.held();
  const first = s.answer('Kept?');
  await logSyncing(s);
  const held = s.review().size;
  const theirs = s.tools('critic').review_block({ blockId: 'plan', revision: s.item().revision ?? 1, comments: [{ line: 4, text: 'And the cache?' }] });
  for (let i = 0; i < 200 && s.review().size === held; i++) await sleep(5);
  assert.equal(s.store.item(s.t.id, s.item().id).review.size < held, true, 'neither is shown while the answer waits');
  await s.settle();
  assert.equal(cache(), 0, 'no turn began with the agent’s comment while the answer waits');
  go();
  const [{ saved }, r] = await Promise.all([first, theirs]);
  assert.equal(r.ok, true, r.message);
  syncedWhenShown(s, saved);
  assert.equal(s.store.item(s.t.id, s.item().id).review.size, s.review().size, 'what the pages read names both');
  assert.deepEqual(await s.said(), ['Why first?', 'Kept?', 'And the cache?']);
  await s.settle();
  await s.end('author'); // the person’s answer has a turn of its own
  assert.equal(cache(), 1, 'its author’s next turn began with it');
  await closed(s);
});
