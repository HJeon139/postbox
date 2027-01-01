// #2602: what happens to the person’s answer to a review when the event log’s write or sync fails under it, when its
// conversation is deleted, and when Postbox stops, while it waits for that sync (designs/architecture/review-threads.md,
// “The person’s answer waits for the log too”).

import assert from 'node:assert/strict';
import fsp from 'node:fs/promises';
import { test } from 'node:test';
import { asideRemoved } from '../server/review-folders.mjs';
import { Store } from '../server/store.mjs';
import { answered, closed, logSyncing, saidIn, sleep, syncedWhenShown } from './review-log-sync-fixture.mjs';
import { heldTurns } from './review-required-fixture.mjs';

// The line of one whose sync failed may be on the disk, and then Retry reads it back whole, as any write’s (#2217).
for (const failing of ['write', 'sync'])
  test(`#2602 an answer whose event log’s ${failing} fails is refused and shown nowhere; after Retry it’s whole or absent, and the next is taken`, async (t) => {
    t.mock.method(console, 'error', () => {}); // the store says the fault
    const s = await answered();
    const before = s.review().size;
    s.control.fail = /** @type {'write' | 'sync'} */ (failing);
    await assert.rejects(s.answer('And why then?'), { status: 503, message: /can’t write its event log \(EIO\)/ });
    assert.deepEqual(s.heard, [], 'nothing of it was heard');
    assert.deepEqual([s.store.writable, s.review().size], [false, before], 'writes are closed, and nothing names its bytes');
    s.control.fail = '';
    await s.store.reload();
    const back = failing === 'sync' ? ['And why then?'] : [];
    assert.deepEqual(await s.said(), ['Why first?', ...back], 'as the log on the disk has it');
    await s.answer('And then?');
    assert.deepEqual(await s.said(), ['Why first?', ...back, 'And then?']);
    await closed(s);
  });

test('#2602 when an answer’s event log sync fails, the answer queued behind it is refused too, and what else was held goes on with no gap', async (t) => {
  t.mock.method(console, 'error', () => {}); // the store says the fault
  const s = await answered();
  const other = s.rt.createThread({ projectId: 'p1', title: 'Other' });
  await s.store.flush();
  const before = s.review().size;
  const go = s.held();
  const first = s.answer('One?').catch((e) => e);
  await logSyncing(s);
  const held = s.review().size;
  const second = s.answer('Two?').catch((e) => e);
  for (let i = 0; i < 200 && s.review().size === held; i++) await sleep(5);
  assert.ok(s.review().size > held, 'the second is decided on the first, and held behind it');
  const seq = s.store.state.seq;
  let theirs = 0;
  s.store.subscribe((/** @type {any} */ ev) => ev.type === 'item.add' && ev.data.threadId === other.id && (theirs = ev.seq));
  s.rt.threads.addItem(other.id, { kind: 'user', text: 'Meanwhile, elsewhere.' });
  s.control.fail = 'sync';
  go();
  const refused = await Promise.all([first, second]);
  assert.deepEqual(
    refused.map((e) => e.status),
    [503, 503],
  );
  assert.deepEqual(s.heard, [], 'neither was shown');
  assert.equal(s.review().size, before, 'nothing names their bytes');
  const mine = s.store.items(other.id).at(-1);
  assert.equal(mine.text, 'Meanwhile, elsewhere.', 'the other conversation’s message is in memory, as every emit is while writes are closed');
  assert.equal(theirs, seq + 1, 'numbered next, with no gap');
  s.control.fail = '';
  await s.store.reload();
  assert.deepEqual(await s.said(), ['Why first?', 'One?', 'Two?'].slice(0, (await s.said()).length), 'whole, in order');
  await closed(s);
});
test('#2602 a conversation deleted during an answer’s event log sync: the answer is shown once synced, then the delete, and nothing is left', async () => {
  const s = await answered();
  const go = s.held();
  const sent = s.answer('And why then?');
  await logSyncing(s);
  s.rt.deleteThread(s.t.id);
  assert.deepEqual(s.heard, [], 'nothing of the answer is shown yet');
  go();
  const { saved } = await sent;
  syncedWhenShown(s, saved);
  assert.equal(s.store.state.threads[s.t.id], undefined, 'the conversation is gone');
  await asideRemoved(s.store);
  assert.deepEqual(await fsp.readdir(`${s.dir}/reviews`), [], 'nothing of it is left');
  await closed(s);
});

test('#2602 Postbox stopping during an answer’s event log sync waits for it, and the answer is there at the next start', async () => {
  const s = await answered();
  const go = s.held();
  const sent = s.answer('And why then?');
  await logSyncing(s);
  let stopped = false;
  // As Postbox stops (server/index.mjs): the reviews’ queues, then the store’s close, which flushes what’s held.
  const stopping = s.rt.apps.reviews
    .settled()
    .then(() => closed(s))
    .then(() => {
      stopped = true;
    });
  await sleep(50);
  assert.equal(stopped, false, 'the stop waits for the answer’s log sync');
  go();
  const [{ saved }] = await Promise.all([sent, stopping]);
  syncedWhenShown(s, saved);
  const store = await new Store(s.dir).load();
  const { rt } = heldTurns(store);
  assert.deepEqual(await saidIn(rt, s.t.id, s.item().id), ['Why first?', 'And why then?']);
  await rt.apps.reviews.settled();
  await store.close();
});
