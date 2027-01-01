// #2602: the person’s answer to a review is shown as done only once the event log is synced through the events that
// say so. Its page hears its item.patch and its line in the conversation, and its act is answered, after that sync, so
// an answer shown as done can’t be lost in a crash (designs/architecture/review-threads.md, “The person’s answer waits
// for the log too”). Its emits are held meanwhile, so what’s decided next is decided on them: never a commit in flight.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { indexedCount } from '../shared/item-index.mjs';
import { answered, closed, logSyncing, SYNC, sleep, syncedWhenShown } from './review-log-sync-fixture.mjs';

test('#2602 an answer isn’t shown as done, on the page or in its reply, while the event log’s sync is pending', async () => {
  const s = await answered();
  const before = s.store.item(s.t.id, s.item().id).review.size;
  const go = s.held();
  let replied = false;
  const sent = s.answer('And why then?').then((r) => {
    replied = true;
    return r;
  });
  await sleep(SYNC + 100); // its journal’s sync has ended
  assert.deepEqual(s.heard, [], 'its page heard nothing of it');
  assert.equal(replied, false, 'its act wasn’t answered');
  assert.equal(s.store.item(s.t.id, s.item().id).review.size, before, 'what the pages read doesn’t have it');
  assert.ok(s.review().size > before, 'what’s decided next does: its emits are held, not a commit in flight');
  assert.ok(s.control.syncing, 'it waits on the log’s sync');
  go();
  const { saved } = await sent;
  assert.deepEqual(
    s.heard.map((h) => h.what),
    ['answer', 'line'],
  );
  syncedWhenShown(s, saved);
  await closed(s);
});

test('#2602 one answer, and three sent together to one review, each wait for the event log’s sync as well as the journal’s', async (t) => {
  const s = await answered();
  const one = await s.answer('And why then?');
  t.diagnostic(`one answer, journal and log syncs ${SYNC} ms each: accepted after ${Math.round(one.ms)} ms`);
  assert.ok(one.ms >= 2 * SYNC, `accepted after ${Math.round(one.ms)} ms`);
  syncedWhenShown(s, one.saved);
  s.heard.length = 0;
  const from = performance.now();
  const three = await Promise.all(['One?', 'Two?', 'Three?'].map((text) => s.answer(text).then((r) => ({ ...r, at: performance.now() - from }))));
  t.diagnostic(`three answers, journal and log syncs ${SYNC} ms each: accepted after ${three.map((r) => Math.round(r.at)).join(', ')} ms`);
  assert.deepEqual(
    s.heard.map((h) => h.what),
    ['answer', 'line', 'answer', 'line', 'answer', 'line'],
  );
  syncedWhenShown(s, three[2].saved);
  assert.deepEqual(await s.said(), ['Why first?', 'And why then?', 'One?', 'Two?', 'Three?']);
  await closed(s);
});
test('#2602 an answer held behind a commit, after another conversation’s message, is heard only once its own line is synced', async () => {
  const s = await answered();
  const other = s.rt.createThread({ projectId: 'p1', title: 'Other' });
  await s.store.flush();
  s.control.log = 0;
  const go = s.held();
  const commit = s.store.commit([{ type: 'settings', data: { theme: 'system' } }]);
  await logSyncing(s);
  s.rt.threads.addItem(other.id, { kind: 'user', text: 'Meanwhile, elsewhere.' }); // held behind the commit, with no sync of its own
  const sent = s.answer('And why then?');
  const held = s.review().size;
  for (let i = 0; i < 200 && s.review().size === held; i++) await sleep(5);
  go();
  await commit;
  const { saved } = await sent;
  syncedWhenShown(s, saved);
  await closed(s);
});

test('#2602 a second answer sent during the first’s event log sync waits its turn, and each is shown only once synced', async () => {
  const s = await answered();
  const go = s.held();
  const first = s.answer('One?');
  await logSyncing(s);
  const second = s.answer('Two?');
  await sleep(SYNC + 50);
  assert.deepEqual(s.heard, [], 'neither is shown');
  go();
  const [, last] = await Promise.all([first, second]);
  assert.deepEqual(
    s.heard.map((h) => h.what),
    ['answer', 'line', 'answer', 'line'],
  );
  syncedWhenShown(s, last.saved);
  assert.deepEqual(await s.said(), ['Why first?', 'One?', 'Two?']);
  await closed(s);
});

test('#2602 another conversation’s message during an answer’s event log sync is held behind it, as behind a commit, with no sync of its own', async (t) => {
  const s = await answered();
  const other = s.rt.createThread({ projectId: 'p1', title: 'Other' });
  await s.store.flush();
  /** @type {{ seq: number, at: number, saved: number }[]} */
  const theirs = [];
  s.store.subscribe(
    (/** @type {any} */ ev) =>
      ev.type === 'item.add' && ev.data.threadId === other.id && theirs.push({ seq: ev.seq, at: performance.now(), saved: s.store.savedThrough }),
  );
  const go = s.held();
  const sent = s.answer('And why then?');
  await logSyncing(s);
  const at = performance.now();
  s.rt.threads.addItem(other.id, { kind: 'user', text: 'Meanwhile, elsewhere.' });
  assert.equal(s.store.pending.items(other.id).at(-1)?.text, 'Meanwhile, elsewhere.', 'what’s decided next sees it');
  await sleep(50);
  assert.deepEqual(theirs, [], 'its page hears it after the answer, in order');
  go();
  const { saved } = await sent;
  await s.settle();
  t.diagnostic(`the other conversation’s message was heard ${Math.round(theirs[0].at - at)} ms after it was sent, the log’s sync held 50 ms of it`);
  assert.ok(theirs[0].seq > Math.max(...s.heard.map((h) => h.seq)), 'numbered after the answer');
  assert.ok(theirs[0].saved < theirs[0].seq && saved < theirs[0].seq, 'heard without waiting for a sync of its own');
  await closed(s);
});

test('#2602 an answer indexes no copy of its conversation, so what it costs doesn’t grow with the conversation', async () => {
  const s = await answered();
  for (let i = 0; i < 1_000; i++) s.store.emit('item.add', { threadId: s.t.id, item: { id: `x${i}`, kind: 'voice', text: 'Filler.' } });
  await s.store.flush();
  assert.equal(s.store.item(s.t.id, 'x999')?.text, 'Filler.', 'the published list is indexed as it grows, once');
  const before = indexedCount();
  await s.answer('And why then?');
  assert.ok(
    indexedCount() - before < 100,
    `${indexedCount() - before} positions indexed: a read of the answer’s item while it waits for the log indexed a copy of the conversation`,
  );
  await closed(s);
});
