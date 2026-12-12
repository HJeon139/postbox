// A review’s journal that was cut short, removed, damaged, or put back from a backup (#2217; designs/review-cases.md, row
// 5.5), and the first use after a restart, read a piece at a time (row 5.7).

import assert from 'node:assert/strict';
import * as io from 'node:fs/promises';
import { test } from 'node:test';
import { sentComments } from '../server/review-pages.mjs';
import { ReviewStore } from '../server/review-store.mjs';
import { Store } from '../server/store.mjs';
import { Disk } from './review-store-disk.mjs';
import { AT, add, again, everything, journalDisk, journalIn, lost, replies, room, starts, walk, words } from './review-store-fixture.mjs';

/** A room on a disk in memory, so a test can open it once for each byte. */
async function inMemory() {
  const disk = new Disk(() => 0);
  return { disk, ...(await room(undefined, { io: disk })) };
}
/** The room opened again on a disk with this journal, or none. @param {any} r @param {Buffer | null} journal */
async function reopened(r, journal) {
  const disk = r.disk.cut();
  if (journal) disk.writeFile(journalIn(r.dir), journal);
  else disk.rm(journalIn(r.dir));
  const store = await new Store(r.dir, { io: disk }).load();
  return { disk, dir: r.dir, store, reviews: new ReviewStore(store) };
}
const bytesOf = (/** @type {any} */ r) => r.disk.readFile(journalIn(r.dir));

const LINES = [
  starts('t1', 'One.'),
  replies('t1', 'Two, é.'),
  starts('t2', 'Three.', { a: 'you', i: 'x' }),
  { k: 's', r: 1, ch: [['t1', { s: 'resolved', on: 1, x: ['The line.', 0] }]] },
  replies('t2', 'Four.'),
];

test('#2217 a journal cut at any byte counts what’s lost and reads the rest, and takes new comments that stay, the loss counted the same', async () => {
  const r = await inMemory();
  await add(r.reviews, ...LINES);
  await r.store.flush();
  const whole = await bytesOf(r);
  const ends = LINES.map(
    (_l, i) =>
      Buffer.byteLength(
        LINES.slice(0, i + 1)
          .map((l) => `${JSON.stringify(l)}\n`)
          .join(''),
      ) - 1,
  );
  for (let cut = 0; cut <= whole.length; cut++) {
    const why = `cut at byte ${cut} of ${whole.length}`;
    let now = await reopened(r, whole.subarray(0, cut));
    const left = ends.filter((end) => end <= cut).length; // a line that lost only its newline is whole
    const said = LINES.slice(0, left)
      .filter((l) => l.k === 'c')
      .map((l) => l.x);
    const all = async () => {
      const { open, finished } = await everything(now.reviews);
      return [...open, ...finished.flat()].flatMap((t) => t.comments).sort();
    };
    assert.equal(await lost(now.reviews), LINES.length - left, why);
    assert.deepEqual(await all(), said.toSorted(), why);
    const at = await add(now.reviews, starts('new', 'After the cut.'), replies('new', 'And again.'));
    for (const when of ['', ', after a restart']) {
      assert.equal(await lost(now.reviews), LINES.length - left, why + when);
      assert.deepEqual(await all(), [...said, 'After the cut.', 'And again.'].sort(), why + when);
      const sent = await walk(now.reviews, (ix, after) => sentComments(ix, /** @type {any} */ (at), { after }));
      assert.deepEqual(
        sent.map((c) => c.text),
        ['After the cut.', 'And again.'],
        why + when,
      );
      await now.store.flush();
      now = await reopened({ ...now }, await bytesOf(now));
    }
  }
});

test('#2217 a missing journal loses every line, and new comments are taken', async () => {
  const r = await room();
  await add(r.reviews, ...LINES);
  await r.store.flush();
  await io.rm(journalIn(r.dir));
  let now = await again(r);
  assert.equal(await lost(now.reviews), 5);
  assert.deepEqual(await words(now.reviews), []);
  // One of the item alone names no byte the journal doesn’t have, and the next line still starts on its own.
  const { review } = now.store.item(...AT);
  await now.reviews.change(...AT, () => ({ lines: [], patch: { v: 1 } }));
  assert.deepEqual(now.store.item(...AT).review, review);
  await add(now.reviews, starts('t9', 'Nine.'));
  await add(now.reviews, replies('t9', 'Ten.'));
  const { size } = now.store.item(...AT).review;
  const added = [starts('t9', 'Nine.'), replies('t9', 'Ten.')].map((l) => `${JSON.stringify(l)}\n`).join('');
  assert.equal(size, review.size + 1 + added.length, 'one newline, before the first');
  now = await again(now);
  assert.equal(await lost(now.reviews), 5);
  assert.deepEqual(await words(now.reviews), [['Nine.', 'Ten.']]);
  await now.store.close();
});

test('#2217 an event log from an earlier day’s backup reads the review as it was then, and goes on from there', async () => {
  const r = await inMemory();
  await add(r.reviews, starts('t1', 'One.'));
  await r.store.flush();
  const then = r.disk.cut();
  await add(r.reviews, replies('t1', 'Two, the day after, at some length.'));
  const now = await reopened({ disk: then, dir: r.dir }, await bytesOf(r));
  assert.deepEqual(await words(now.reviews), [['One.']]);
  await add(now.reviews, replies('t1', 'Two, anew.'));
  assert.deepEqual(await words(now.reviews), [['One.', 'Two, anew.']]);
  assert.equal(await lost(now.reviews), 0);
});

test('#2217 damage inside a journal loses only the lines it’s in, and the replies of a thread whose first line it took', async () => {
  const r = await inMemory();
  await add(r.reviews, ...LINES);
  await r.store.flush();
  const whole = await bytesOf(r);
  const damaged = async (/** @type {string} */ find, /** @type {string} */ put) => {
    const bytes = Buffer.from(whole);
    bytes.write(put, bytes.indexOf(find));
    const now = await reopened(r, bytes);
    return [await lost(now.reviews), (await everything(now.reviews)).open.map((t) => t.comments)];
  };
  assert.deepEqual(await damaged('Two', '"},'), [1, [['Three.', 'Four.']]], 'one comment');
  assert.deepEqual(await damaged('"p"', '"q"'), [2, [['Three.', 'Four.']]], 'a thread’s first line, so its reply too');
  assert.deepEqual(await damaged('"on"', '"om"'), [2, [['Three.', 'Four.']]], 'the revision it was started on');
  assert.deepEqual(
    await damaged('"ch"', '"cx"'),
    [
      1,
      [
        ['Three.', 'Four.'],
        ['One.', 'Two, é.'],
      ],
    ],
    'a change of threads',
  );
  assert.deepEqual(
    await damaged('"s"', '"z"'),
    [
      1,
      [
        ['Three.', 'Four.'],
        ['One.', 'Two, é.'],
      ],
    ],
    'a kind there isn’t',
  );
});

test('#2217 a comment added after the journal’s last newline was damaged is on a line of its own', async () => {
  const r = await inMemory();
  await add(r.reviews, starts('t1', 'One.'));
  await r.store.flush();
  const bytes = Buffer.from(await bytesOf(r));
  bytes[bytes.length - 1] = 0;
  let now = await reopened(r, bytes);
  await add(now.reviews, replies('t1', 'Two.'));
  await now.store.flush();
  now = await reopened(now, await bytesOf(now));
  assert.deepEqual([await words(now.reviews), await lost(now.reviews)], [[['One.', 'Two.']], 0]);
});

test('#2217 a journal that can’t be read once is read at the next use', async () => {
  const faults = /** @type {any} */ ({});
  const r = await room(undefined, { io: journalDisk(faults) });
  await add(r.reviews, starts('t1', 'One.'));
  const reviews = new ReviewStore(r.store);
  faults.read = () => {
    throw Object.assign(new Error('the read failed'), { code: 'EIO' });
  };
  await assert.rejects(words(reviews), /the read failed/);
  delete faults.read;
  assert.deepEqual(await words(reviews), [['One.']]);
  await r.store.close();
});

test('#2217 zeros between two halves of lines never make one of them', async () => {
  const r = await inMemory();
  const PIECE = 256 * 1024;
  const first = `${JSON.stringify(starts('t1', 'x'.repeat(1_000)))}\n`;
  const pad = `${JSON.stringify(starts('t2', 'One.'))}\n`;
  await add(r.reviews, starts('t1', 'x'.repeat(1_000)), starts('t2', 'One.'));
  const halves = [JSON.stringify(starts('t3', 'The start')).split('start')[0], `end."${JSON.stringify(starts('t3', '')).split('"x":""')[1]}\n`];
  // The zeros end where a piece does, so the next one starts with the other half.
  const bytes = Buffer.concat([
    Buffer.from(first + pad + halves[0]),
    Buffer.alloc(PIECE - first.length - pad.length - halves[0].length),
    Buffer.from(halves[1]),
  ]);
  r.store.emit('item.patch', { threadId: 'th', id: 'it', patch: { review: { size: bytes.length, lines: 3 } } });
  await r.store.flush();
  const now = await reopened(r, bytes);
  assert.deepEqual(
    (await words(now.reviews)).map(([w]) => w.slice(0, 4)),
    ['One.', 'xxxx'],
  );
  assert.equal(await lost(now.reviews), 1);
});

test('#2217 the first use after a restart reads the journal once, at most 256 KiB between turns of the event loop', async () => {
  let r = await room();
  const long = 'é'.repeat(4_000);
  await add(r.reviews, ...Array.from({ length: 150 }, (_v, i) => starts(`t${i}`, `${i} ${long}`)));
  const { size } = r.store.item(...AT).review;
  assert.ok(size > 4 * 256 * 1024);
  let turns = 0;
  /** @type {[turn: number, bytes: number][]} */
  const reads = [];
  await r.store.close();
  const faults = { read: (/** @type {any[]} */ _buffer, _off, _length, /** @type {number} */ at) => reads.push([turns, at]) };
  r = { dir: r.dir, store: await new Store(r.dir, { io: journalDisk(/** @type {any} */ (faults)) }).load(), reviews: /** @type {any} */ (null) };
  r.reviews = new ReviewStore(r.store);
  let reading = true;
  const others = () => {
    turns++;
    if (reading) setImmediate(others);
  };
  setImmediate(others);
  assert.deepEqual(await Promise.all([lost(r.reviews), lost(r.reviews)]), [0, 0]);
  reading = false;
  const starting = reads.map(([, at]) => at);
  assert.deepEqual(
    starting,
    Array.from({ length: Math.ceil(size / (256 * 1024)) }, (_v, i) => i * 256 * 1024),
    'each piece once, though two asked',
  );
  assert.equal(new Set(reads.map(([turn]) => turn)).size, reads.length, 'others had a turn between any two');
  await r.store.close();
});
