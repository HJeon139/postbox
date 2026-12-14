// The store of a review’s comments when the event log fails (#2217; designs/review-cases.md, row 5.3): what’s refused, what
// Retry brings back, and that no comment has another’s words, though its bytes are where another’s were.

import assert from 'node:assert/strict';
import * as io from 'node:fs/promises';
import { test } from 'node:test';
import { threadComments } from '../server/review-pages.mjs';
import { AT, add, again, journalDisk, journalIn, lost, replies, room, starts, words } from './review-store-fixture.mjs';
import { disk } from './store-jsonl-fixture.mjs';
import { eio, hold, logDisk } from './store-retry-fixture.mjs';

const quiet = (/** @type {any} */ t) => t.mock.method(console, 'error', () => {}); // the store says each fault
/** A disk with faults of its own for the journal and for the log. @param {any} journal @param {any} log */
const diskWith = (journal, log) => {
  const [journals, logs] = [journalDisk(journal), logDisk(log)];
  return disk({
    open: (/** @type {string} */ path, /** @type {any[]} */ ...rest) => /** @type {any} */ (path.includes('reviews') ? journals : logs).open(path, ...rest),
  });
};

for (const landed of [false, true])
  test(`#2217 the log’s sync fails with two comments queued, its lines ${landed ? 'on the disk' : 'lost'}: after Retry each comment is whole or absent, and none has another’s words`, async (t) => {
    quiet(t);
    const faults = /** @type {any} */ ({});
    const r = await room(undefined, { io: logDisk(faults) });
    await add(r.reviews, starts('t1', 'One.'));
    await r.store.flush();
    if (landed)
      faults.sync = () => {
        throw eio('the sync failed');
      };
    else
      faults.write = () => {
        throw eio('the write failed');
      };
    const failed = new Promise((resolve) => r.store.onStatus(resolve));
    const told = ['Two, deletes user data.', 'Three, looks fine.'].map((x) =>
      add(r.reviews, replies('t1', x)).then(
        () => 'taken',
        (e) => e.message,
      ),
    );
    r.store.flush().catch(() => {});
    await failed;
    const [two, three] = await Promise.all(told);
    for (const k of Object.keys(faults)) delete faults[k];
    await r.store.reload();
    const after = (await words(r.reviews))[0];
    assert.deepEqual(after, ['One.', 'Two, deletes user data.', 'Three, looks fine.'].slice(0, after.length), 'whole, in order');
    if (landed && two === 'taken') assert.ok(after.length > 1, 'one whose event is on the disk is there');
    if (three !== 'taken') assert.ok(after.length < 3, 'one refused is absent');
    await add(r.reviews, replies('t1', 'Four, of another length.'));
    const now = await again(r);
    assert.deepEqual(await words(now.reviews), [[...after, 'Four, of another length.']]);
    await now.store.close();
  });

// The bytes of the undone comment are another’s by the time they’re read: a whole line of it, or part of one.
for (const [what, text] of [
  ['of the same length', 'In t2, as long.'],
  ['of another length', 'In t2, and longer than what was there.'],
])
  test(`#2217 a page read across a Retry gives no comment the words of one ${what} that took its place`, async (t) => {
    quiet(t);
    const [journal, log] = /** @type {any[]} */ ([{}, {}]);
    const { store, reviews } = await room(undefined, { io: diskWith(journal, log) });
    await add(reviews, starts('t1', 'One.'), starts('t2', 'Two.'));
    await store.flush();
    log.write = () => {
      throw eio('the write failed');
    };
    await add(reviews, replies('t1', 'In t1, undone.!'));
    await assert.rejects(store.flush());
    const held = hold();
    journal.read = held.wait;
    const page = reviews.page(...AT, (index) => threadComments(index, 't1'));
    await held.reached;
    delete journal.read;
    delete log.write;
    await store.reload();
    const next = add(reviews, replies('t2', text)); // which waits for the page
    held.release();
    assert.deepEqual((await page).entries, [{ author: '@critic', text: 'One.' }]);
    await next;
    await store.close();
  });

test('#2217 a write that was late when the log failed ends before the next begins, after Retry', async (t) => {
  quiet(t);
  const faults = /** @type {any} */ ({});
  const log = /** @type {any} */ ({});
  const { store, reviews } = await room(undefined, { io: diskWith(faults, log) });
  await add(reviews, starts('t1', 'One.'));
  await store.flush();
  const held = hold();
  faults.write = async (/** @type {any} */ handle, /** @type {any[]} */ args) => {
    delete faults.write;
    await held.wait();
    return handle.write(...args);
  };
  const late = add(reviews, replies('t1', 'Two, late, and longer than what comes after it.'));
  await held.reached;
  log.write = () => {
    throw eio('the write failed');
  };
  store.emit('item.patch', { threadId: 'th', id: 'other', patch: { v: 1 } });
  await assert.rejects(store.flush());
  delete log.write;
  await store.reload();
  const next = [add(reviews, replies('t1', 'Three.')), add(reviews, replies('t1', 'Four.'))];
  held.release();
  await assert.rejects(late, /Nothing was changed: Postbox read its data again/);
  await Promise.all(next);
  assert.deepEqual(await words(reviews), [['One.', 'Three.', 'Four.']]);
  assert.equal(await lost(reviews), 0);
  await store.close();
});

test('#2217 while the store is closed, or closes as a change is decided, nothing is written', async (t) => {
  quiet(t);
  const { dir, store, reviews } = await room();
  await add(reviews, starts('t1', 'One.'));
  const before = await io.readFile(journalIn(dir));
  const closes = reviews.change(...AT, async () => {
    store.fail(eio('the log failed'));
    return { lines: [replies('t1', 'Two.')] };
  });
  await assert.rejects(closes, /Nothing was changed: Postbox can’t write its event log/);
  await assert.rejects(
    reviews.change(...AT, () => assert.fail('decided while the store was closed')),
    /Nothing was changed: Postbox can’t write its event log/,
  );
  assert.deepEqual(await io.readFile(journalIn(dir)), before);
  await store.reload();
  await add(reviews, replies('t1', 'Three.'));
  assert.deepEqual(await words(reviews), [['One.', 'Three.']]);
  const now = await io.readFile(journalIn(dir));
  const closing = store.close();
  assert.equal(store.writable, true);
  await assert.rejects(add(reviews, replies('t1', 'Four.')), /Nothing was changed/);
  await closing;
  assert.deepEqual(await io.readFile(journalIn(dir)), now);
});
