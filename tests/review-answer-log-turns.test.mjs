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
