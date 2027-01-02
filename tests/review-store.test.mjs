// The store of a review’s comments (#2217; designs/review-cases.md, sheet 5, rows 5.2, 5.4, 5.6 and 5.10): one change
// after another, and one its file can’t take. What a failed event log does is in review-store-outage.test.mjs, and a
// damaged journal in review-journal.test.mjs.

import assert from 'node:assert/strict';
import fsp, * as io from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ReviewStore } from '../server/review-store.mjs';
import { AT, add, again, journalDisk, journalIn, lost, replies, room, starts, words } from './review-store-fixture.mjs';
import { disk, handleWith } from './store-jsonl-fixture.mjs';
import { eio, hold } from './store-retry-fixture.mjs';

test('#2217 a torn last line is gone, and the next comment is whole', async () => {
  const r = await room();
  await add(r.reviews, starts('t1', 'One.'));
  await r.store.flush();
  await io.appendFile(journalIn(r.dir), `${JSON.stringify(replies('t1', 'Never named, and long enough to run on past the next.'))}\n{"k":"c","t":"t1`);
  let now = await again(r);
  assert.deepEqual(await words(now.reviews), [['One.']]);
  await add(now.reviews, replies('t1', 'Two.'));
  assert.deepEqual(await words(now.reviews), [['One.', 'Two.']]);
  now = await again(now);
  assert.deepEqual(await words(now.reviews), [['One.', 'Two.']]);
  assert.equal(await lost(now.reviews), 0);
  await now.store.close();
});

test('#2217 a change the journal can’t be written for is refused, saying why, and the next is taken', async () => {
  const faults = /** @type {any} */ ({});
  const r = await room(undefined, { io: journalDisk(faults) });
  await add(r.reviews, starts('t1', 'One.'));
  const before = structuredClone(r.store.item(...AT));
  faults.write = async (/** @type {any} */ handle, /** @type {any[]} */ [bytes, off, length, at]) => {
    await handle.write(bytes, off, length >> 1, at);
    throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
  };
  let sent = false;
  const refused = r.reviews.change(...AT, () => ({ lines: [replies('t1', 'Two, longer than the next.')], patch: { v: 9 }, sent: () => (sent = true) }));
  await assert.rejects(refused, /Nothing was changed: .*\(ENOSPC\)\. Free some space/);
  assert.deepEqual([r.store.item(...AT), sent], [before, false], 'no event, and no one hears it');
  delete faults.write;
  await add(r.reviews, replies('t1', 'Three.'));
  assert.deepEqual(await words(r.reviews), [['One.', 'Three.']]);
  const now = await again(r);
  assert.deepEqual(await words(now.reviews), [['One.', 'Three.']]);
  await now.store.close();
});

test('#2217 a write the disk takes in parts lands whole, where it belongs', async () => {
  const parts = (/** @type {any} */ handle, /** @type {any[]} */ [bytes, off, length, at]) => handle.write(bytes, off, Math.min(length, 7), at);
  const r = await room(undefined, { io: journalDisk({ write: parts }) });
  await add(r.reviews, starts('t1', 'One.'));
  await add(r.reviews, replies('t1', 'Two.'));
  assert.deepEqual(await words(r.reviews), [['One.', 'Two.']]);
  await r.store.close();
});

test('#2217 a journal removed while Postbox runs refuses one comment, then takes the next and counts what’s lost', async () => {
  const r = await room();
  await add(r.reviews, starts('t1', 'One.'), replies('t1', 'Two.'));
  await io.rm(journalIn(r.dir));
  await assert.rejects(add(r.reviews, starts('t2', 'Three.')), /Nothing was changed/);
  await add(r.reviews, starts('t2', 'Four.'));
  assert.deepEqual(await words(r.reviews), [['Four.']]);
  assert.equal(await lost(r.reviews), 2);
  await r.store.close();
});

test('#2217 of two changes at once, the second is decided on the first’s result', async () => {
  const { store, reviews } = await room();
  const count = (/** @type {any} */ { index, item }) => {
    const n = index.threads.get('t1')?.comments.length ?? 0;
    return { lines: [n ? replies('t1', `${n} before, ${item.v}`) : starts('t1', 'None before.')], patch: { v: item.v + 1 } };
  };
  await Promise.all([reviews.change(...AT, count), reviews.change(...AT, count), reviews.change(...AT, count)]);
  assert.deepEqual(await words(reviews), [['None before.', '1 before, 1', '2 before, 2']]);
  await store.close();
});

test('#2217 a refused change doesn’t stop the one after it, nor does one with nothing to write', async () => {
  const { store, reviews } = await room();
  const first = reviews.change(...AT, () => {
    throw new Error('@critic deleted that thread.');
  });
  const second = reviews.change(...AT, () => null);
  const third = add(reviews, starts('t1', 'One.'));
  await assert.rejects(first, /@critic deleted that thread/);
  assert.equal(await second, null);
  await third;
  assert.deepEqual(await words(reviews), [['One.']]);
  await store.close();
});

test('#2217 a change of the item alone writes nothing to the journal', async () => {
  const { dir, store, reviews } = await room();
  await reviews.change(...AT, () => ({ lines: [], patch: { v: 1 } }));
  await assert.rejects(io.stat(journalIn(dir)), { code: 'ENOENT' }); // no file for a review with no comments
  await add(reviews, starts('t1', 'One.'));
  const before = await io.readFile(journalIn(dir));
  await reviews.change(...AT, () => ({ lines: [], patch: { closed: { by: 'you' } } }));
  assert.deepEqual(store.item(...AT).closed, { by: 'you' });
  assert.deepEqual(await io.readFile(journalIn(dir)), before);
  assert.deepEqual(await words(reviews), [['One.']]);
  await store.close();
});

test('#2217 a review deleted while its comment is written takes no event', async () => {
  const faults = /** @type {any} */ ({});
  const { store, reviews } = await room(undefined, { io: journalDisk(faults) });
  await add(reviews, starts('t1', 'One.'));
  faults.write = (/** @type {any} */ handle, /** @type {any[]} */ args) => {
    store.emit('remove', { kind: 'thread', id: 'th' });
    return handle.write(...args);
  };
  let sent = false;
  await assert.rejects(
    reviews.change(...AT, () => ({ lines: [replies('t1', 'Two.')], sent: () => (sent = true) })),
    /review was deleted/,
  );
  assert.equal(sent, false);
  await assert.rejects(
    reviews.page(...AT, () => assert.fail('found')),
    /review was deleted/,
  );
  await store.close();
});

test('#2217 a review still held behind a commit takes comments', async () => {
  const { store, reviews } = await room();
  const commit = store.commit([{ type: 'item.patch', data: { threadId: 'th', id: 'other', patch: { v: 1 } } }]);
  store.emit('item.add', { threadId: 'th', item: { id: 'held', kind: 'block' } });
  assert.equal(store.item('th', 'held'), undefined);
  const taken = reviews.change('th', 'held', ({ item }) => ({ lines: [starts('t1', 'One.')], patch: { was: item.kind } }));
  await Promise.all([commit, taken]);
  assert.deepEqual([store.item('th', 'held').review.lines, store.item('th', 'held').was], [1, 'block']);
  await store.close();
});

test('#2217 settled() waits for the changes under way, so the store can close after it', async () => {
  const { store, reviews } = await room();
  let taken = 0;
  for (const x of ['One.', 'Two.', 'Three.']) void reviews.change(...AT, () => ({ lines: [starts(x, x)], sent: () => taken++ }));
  await reviews.settled();
  assert.equal(taken, 3);
  await store.close();
});

test('#2217 settled() waits for a change sent while it waits, too', async () => {
  const faults = /** @type {any} */ ({});
  const { store, reviews } = await room(undefined, { io: journalDisk(faults) });
  const held = [hold(), hold()];
  const gates = [...held];
  faults.write = async (/** @type {any} */ handle, /** @type {any[]} */ args) => {
    await gates.shift()?.wait();
    return handle.write(...args);
  };
  const first = add(reviews, starts('t1', 'One.'));
  await held[0].reached;
  let settled = false;
  const waiting = reviews.settled().then(() => (settled = true));
  const second = add(reviews, replies('t1', 'Two.'));
  held[0].release();
  await first;
  await held[1].reached;
  assert.equal(settled, false, 'the second is still writing');
  held[1].release();
  await Promise.all([second, waiting]);
  await store.close();
});

test('#2217 a journal that isn’t a file of its own is refused in plain words, and what it leads to is left alone', async () => {
  let open = 0;
  const counted = disk({
    async open(/** @type {string} */ path, /** @type {any[]} */ ...rest) {
      const handle = await /** @type {any} */ (io).open(path, ...rest);
      if (!path.includes('reviews')) return handle;
      open++;
      return handleWith(handle, { close: () => handle.close().then(() => open--) });
    },
  });
  const { dir, store, reviews } = await room(undefined, { io: counted });
  await io.mkdir(dirname(journalIn(dir)), { recursive: true });
  const other = join(dir, 'other.txt');
  await io.writeFile(other, 'Someone’s file.');
  for (const [what, make] of /** @type {[string, () => Promise<any>][]} */ ([
    ['a link', () => io.symlink(other, journalIn(dir))],
    ['a folder', () => io.mkdir(journalIn(dir))],
  ])) {
    await make();
    const why = /Nothing was changed: Postbox couldn’t write this review’s comments \(it isn’t a file of its own\)/;
    await assert.rejects(add(reviews, starts('t1', 'One.')), why, what);
    store.emit('item.patch', { threadId: 'th', id: 'it', patch: { review: { size: 5, lines: 1 } } });
    await assert.rejects(words(new ReviewStore(store)), /^Error: Postbox couldn’t read this review’s comments \(it isn’t a file of its own\)/, what);
    store.emit('item.patch', { threadId: 'th', id: 'it', patch: { review: { size: 0, lines: 0 } } });
    await io.rm(journalIn(dir), { recursive: true });
  }
  assert.equal(await io.readFile(other, 'utf8'), 'Someone’s file.');
  assert.equal(open, 0, 'each is closed');
  await add(reviews, starts('t1', 'One.'));
  assert.deepEqual(await words(reviews), [['One.']]);
  await store.close();
});

test('#2217 who hears a change is told in the tick of its event', async () => {
  const { store, reviews } = await room();
  /** @type {any[]} */
  const heard = [];
  store.subscribe((/** @type {any} */ ev) => {
    heard.push(ev.type);
    queueMicrotask(() => heard.push('a tick later'));
  });
  await reviews.change(...AT, () => ({ lines: [starts('t1', 'One.')], sent: () => heard.push('sent') }));
  assert.deepEqual(heard, ['item.patch', 'sent', 'a tick later']);
  await store.close();
});

test('#2217 a revision’s line damaged while Postbox runs refuses the one change that reads it, and the next reads the journal again', async () => {
  const { dir, store, reviews } = await room();
  await add(reviews, starts('t1', 'One.'), { k: 'r', r: 2, kept: [[1, 1, 1]] });
  const whole = await io.readFile(journalIn(dir));
  const bytes = Buffer.from(whole);
  bytes[whole.indexOf('kept') + 1] = 0x58;
  await io.writeFile(journalIn(dir), bytes);
  const since = () =>
    reviews.change(...AT, async ({ keptSince }) => {
      assert.equal(await keptSince(1, 2), null, 'what it kept is lost');
      return { lines: [replies('t1', 'Two.')] };
    });
  await assert.rejects(since(), /^Error: Nothing was changed: Postbox couldn’t read this review’s comments \(a line isn’t what was written\)/);
  await since();
  assert.deepEqual([await words(reviews), await lost(reviews)], [[['One.', 'Two.']], 1]);
  await store.close();
});

test('#2217 a journal is the owner’s alone, and its name is on the disk before its event', async (t) => {
  const faults = /** @type {any} */ ({});
  const r = await room(undefined, { io: journalDisk(faults) });
  /** @type {string[]} */
  const opened = [];
  let fails = true;
  // A folder is opened to be synced off the server’s thread (#2602), as node:fs/promises gives it.
  const real = fsp.open;
  fsp.open = /** @type {any} */ (
    async (/** @type {any} */ p, /** @type {any} */ flags, /** @type {any} */ mode) => {
      const handle = await real(p, flags, mode);
      if (flags !== 'r') return handle;
      opened.push(String(p));
      return handleWith(handle, { sync: () => (fails ? Promise.reject(eio('the folder’s sync failed')) : handle.sync()) });
    }
  );
  syncBuiltinESMExports();
  t.after(() => {
    fsp.open = real;
    syncBuiltinESMExports();
  });
  const path = journalIn(r.dir);
  // Its folders are made but not synced, then the file is there with nothing named in it: the next write does it all.
  await assert.rejects(add(r.reviews, starts('t1', 'One.')), /EIO/);
  fails = false;
  faults.write = () => Promise.reject(Object.assign(new Error('no space left on device'), { code: 'ENOSPC' }));
  await assert.rejects(add(r.reviews, starts('t1', 'One.')), /ENOSPC/);
  delete faults.write;
  opened.length = 0;
  await r.reviews.change(...AT, () => ({ lines: [starts('t1', 'One.')], sent: () => opened.push('the event') }));
  // The folders sync side by side, in no set order, and every one before the event.
  assert.equal(opened.at(-1), 'the event');
  assert.deepEqual(opened.slice(0, -1).sort(), [r.dir, join(r.dir, 'reviews'), dirname(path)].sort());
  opened.length = 0;
  await add(r.reviews, replies('t1', 'Two.'));
  assert.deepEqual(opened, [], 'only once');
  const mode = async (/** @type {string} */ p) => (await io.stat(p)).mode & 0o777;
  assert.deepEqual([await mode(path), await mode(dirname(path))], [0o600, 0o700]);
  await r.store.close();
});
