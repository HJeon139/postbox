// A review’s pages (#2217; designs/review-cases.md, row 5.8): what’s on each, and that one reads the same however long the
// review is.

import assert from 'node:assert/strict';
import * as io from 'node:fs/promises';
import { dirname } from 'node:path';
import { test } from 'node:test';
import { journalRows } from '../server/review-journal.mjs';
import { finishedThreads, openThreads, sentComments, threadComments } from '../server/review-pages.mjs';
import { ReviewStore } from '../server/review-store.mjs';
import { AT, add, journalDisk, journalIn, replies, room, starts, walk } from './review-store-fixture.mjs';

const change = (/** @type {string} */ id, /** @type {any} */ to) => ({ k: 's', r: 1, ch: [[id, to]] });
const ids = (/** @type {{ entries: any[] }} */ page) => page.entries.map((e) => e.id);
const texts = (/** @type {any[]} */ comments) => comments.map((c) => c.text);

test('#2217 the open threads come newest first, 20 a page, each with its first comment and its newest two', async () => {
  const { store, reviews } = await room();
  await add(reviews, ...Array.from({ length: 45 }, (_v, i) => starts(`t${i}`, `${i}`, { p: { line: i + 1, quote: 'x' } })));
  await add(reviews, ...['a', 'b', 'c'].map((x) => replies('t44', x)), replies('t43', 'd'));
  await add(reviews, change('t40', { s: 'addressed' }), change('t41', { s: 'resolved', on: 1, x: ['x', 0] }));
  const page = await reviews.page(...AT, (ix) => openThreads(ix));
  assert.deepEqual([page.entries.length, page.next === null], [20, false]);
  const { key: _key, ...newest } = page.entries[0];
  assert.deepEqual(newest, {
    id: 't44',
    by: '@critic',
    started: 1,
    status: 'open',
    place: { line: 45, quote: 'x' },
    on: 1,
    old: null,
    count: 4,
    comments: [
      { author: '@critic', text: '44' },
      { author: '@author', text: 'b' },
      { author: '@author', text: 'c' },
    ],
  });
  assert.deepEqual(texts(page.entries[1].comments), ['43', 'd']);
  const all = await walk(reviews, (ix, before) => openThreads(ix, { before }));
  assert.deepEqual(
    all.map((t) => t.id),
    Array.from({ length: 45 }, (_v, i) => `t${44 - i}`).filter((id) => id !== 't41'),
  );
  await store.close();
});

test('#2217 a page that’s exactly full is the last', async () => {
  const { store, reviews } = await room();
  await add(reviews, ...Array.from({ length: 20 }, (_v, i) => starts(`t${i}`, `${i}`)));
  const page = await reviews.page(...AT, (ix) => openThreads(ix));
  assert.deepEqual([page.entries.length, page.next], [20, null]);
  await store.close();
});

test('#2217 a page of open threads can be one starter’s, or those on a range of lines', async () => {
  const { store, reviews } = await room();
  await add(
    reviews,
    starts('t1', '1', { p: { line: 1 } }),
    starts('t2', '2', { p: { line: 3, endLine: 5 }, a: 'you' }),
    starts('t3', '3', { p: { line: 6 } }),
    starts('t4', '4', { p: { anchor: 'chart' }, a: 'you' }),
  );
  const open = (/** @type {any} */ which) => reviews.page(...AT, (ix) => openThreads(ix, which)).then(ids);
  assert.deepEqual(await open({ by: 'you' }), ['t4', 't2']);
  assert.deepEqual(await open({ lines: [4, 6] }), ['t3', 't2']);
  assert.deepEqual(await open({ lines: [1, 3] }), ['t2', 't1']);
  // Off its text, t3 is past the end of a draft of 2 lines, so it's shown on the last.
  assert.deepEqual(await open({ lines: [2, 2], last: 2 }), ['t3', 't2']);
  assert.deepEqual(await open({ lines: [1, 1], last: 2 }), ['t1']);
  await store.close();
});

test('#2217 the finished threads are under the revision each was started on, the last to finish first, 50 a page', async () => {
  const { store, reviews } = await room();
  await add(reviews, ...Array.from({ length: 60 }, (_v, i) => starts(`t${i}`, `${i}`)), starts('late', 'On revision 2.', { on: 2 }));
  const finished = { s: 'resolved', on: 2, x: ['Above.\nThe line.', 1] };
  await add(reviews, change('late', finished), ...Array.from({ length: 60 }, (_v, i) => change(`t${i}`, finished)));
  await add(reviews, change('t5', { s: 'open', on: 2, x: null }), change('t9', { s: 'deleted' }));
  const first = await reviews.page(...AT, (ix) => finishedThreads(ix, 1));
  assert.equal(first.entries.length, 50);
  const left = Array.from({ length: 60 }, (_v, i) => `t${59 - i}`).filter((id) => id !== 't5' && id !== 't9');
  const all = await walk(reviews, (ix, before) => finishedThreads(ix, 1, { before }));
  assert.deepEqual(
    all.map((t) => t.id),
    ['t9', ...left],
  );
  assert.deepEqual([all[1].old, all[1].status, all[1].on], [['Above.\nThe line.', 1], 'resolved', 2]);
  // A status it had already moves no thread in its list.
  await add(reviews, change('t3', { s: 'resolved' }), change('t9', { s: 'deleted' }), change('t8', { s: 'deleted' }));
  const now = await walk(reviews, (ix, before) => finishedThreads(ix, 1, { before }));
  assert.deepEqual(
    now.map((t) => t.id),
    ['t8', 't9', ...left.filter((id) => id !== 't8')],
  );
  assert.deepEqual(ids(await reviews.page(...AT, (ix) => finishedThreads(ix, 2))), ['late']);
  assert.deepEqual(ids(await reviews.page(...AT, (ix) => finishedThreads(ix, 7))), []);
  await store.close();
});

test('#2217 no page gives a deleted thread’s words but a send’s, marked deleted', async () => {
  const { store, reviews } = await room();
  await add(reviews, starts('t1', 'One.'));
  const sent = await add(reviews, replies('t1', 'From the person.', { a: 'you' }));
  await add(reviews, change('t1', { s: 'deleted', on: 1, x: ['Above.\nThe line.', 1] }));
  const [gone] = (await reviews.page(...AT, (ix) => finishedThreads(ix, 1))).entries;
  assert.deepEqual([gone.status, gone.count, gone.old, gone.comments], ['deleted', 2, null, []]);
  assert.deepEqual(await reviews.page(...AT, (ix) => threadComments(ix, 't1')), { entries: [], next: null });
  const send = await reviews.page(...AT, (ix) => sentComments(ix, /** @type {any} */ (sent)));
  assert.deepEqual(send, { entries: [{ author: 'you', text: 'From the person.', threadId: 't1', deleted: true }], next: null });
  await store.close();
});

test('#2217 a thread’s comments come newest first, and a send’s in the order sent, 50 a page', async () => {
  const { store, reviews } = await room();
  const said = Array.from({ length: 120 }, (_v, i) => `${i}`);
  await add(reviews, starts('t0', 'Before.'));
  const sent = /** @type {any} */ (await add(reviews, starts('t1', said[0]), ...said.slice(1).map((x) => replies('t1', x, { e: x === '119' }))));
  await add(reviews, replies('t1', 'After.'));
  const page = await reviews.page(...AT, (ix) => threadComments(ix, 't1'));
  assert.deepEqual(texts(page.entries), ['After.', ...said.slice(71).reverse()]);
  assert.equal(page.entries[1].edited, true);
  assert.deepEqual(texts(await walk(reviews, (ix, before) => threadComments(ix, 't1', { before }))), ['After.', ...said.toReversed()]);
  const first = await reviews.page(...AT, (ix) => sentComments(ix, sent));
  assert.deepEqual([texts(first.entries), first.next], [said.slice(0, 50), 50]);
  assert.deepEqual(texts(await walk(reviews, (ix, after) => sentComments(ix, sent, { after }))), said);
  assert.deepEqual(first.entries[0], { author: '@critic', text: '0', threadId: 't1' });
  const [from, to] = sent;
  for (const [why, bytes] of /** @type {[string, [number, number]][]} */ ([
    ['past the journal', [from, to + 10_000]],
    ['starts in a comment', [from - 5, to]],
    ['ends in one', [from, to - 5]],
  ]))
    assert.deepEqual(await reviews.page(...AT, (ix) => sentComments(ix, bytes)), { entries: [], next: null }, why);
  assert.deepEqual(await reviews.page(...AT, (ix) => threadComments(ix, 'none')), { entries: [], next: null });
  await store.close();
});

test('#2217 a page’s cursor is a whole number from 0 up, or the page is refused', async () => {
  const { store, reviews } = await room();
  const sent = /** @type {any} */ (await add(reviews, starts('t1', 'One.'), replies('t1', 'Two.')));
  const finds = /** @type {((ix: any, cursor: any) => any)[]} */ ([
    (ix, before) => openThreads(ix, { before }),
    (ix, before) => finishedThreads(ix, 1, { before }),
    (ix, before) => threadComments(ix, 't1', { before }),
    (ix, after) => sentComments(ix, sent, { after }),
  ]);
  for (const find of finds) {
    for (const cursor of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60, '1', null, {}])
      await assert.rejects(
        reviews.page(...AT, (ix) => find(ix, cursor)),
        /no such page/,
        String(cursor),
      );
    await reviews.page(...AT, (ix) => find(ix, 0));
  }
  await store.close();
});

test('#2217 a thread that finishes, opens or starts while its list is paged is never drawn out of order, and the rest once each', async () => {
  const { store, reviews } = await room();
  await add(reviews, ...Array.from({ length: 50 }, (_v, i) => starts(`t${i}`, `${i}`)));
  const first = await reviews.page(...AT, (ix) => openThreads(ix));
  await add(reviews, change('t40', { s: 'resolved', on: 1, x: ['x', 0] }), change('t10', { s: 'resolved', on: 1, x: ['x', 0] }), starts('new', 'New.'));
  await add(reviews, change('t40', { s: 'open', x: null }));
  const second = await reviews.page(...AT, (ix) => openThreads(ix, { before: /** @type {number} */ (first.next) }));
  assert.deepEqual(
    ids(second),
    Array.from({ length: 21 }, (_v, i) => `t${29 - i}`).filter((id) => id !== 't10'),
  );
  await store.close();
});

/** A review with n threads of 3 comments, half of them finished, whose last has 120, and what each page of it reads. @param {number} n */
async function readsAt(n) {
  const base = await room();
  const id = (/** @type {number} */ i) => `critic-${String(i).padStart(6, '0')}`;
  const threads = Array.from({ length: n }, (_v, i) => [
    starts(id(i), 'The words.', { p: { line: 100 + (i % 50) } }),
    replies(id(i), 'More.'),
    replies(id(i), 'Yet more.'),
  ]);
  const finished = Array.from({ length: n / 2 }, (_v, i) => change(id(2 * i), { s: 'resolved', on: 1, x: ['Above.\nThe line.', 1] }));
  const before = Buffer.concat(journalRows([...threads.flat(), ...finished], 0));
  const send = Array.from({ length: 120 }, () => replies(id(n - 1), 'The words.'));
  await io.mkdir(dirname(journalIn(base.dir)), { recursive: true });
  await io.writeFile(journalIn(base.dir), before);
  base.store.emit('item.patch', { threadId: 'th', id: 'it', patch: { review: { size: before.length, lines: threads.length * 3 + finished.length } } });
  const faults = /** @type {any} */ ({});
  base.store.io = /** @type {any} */ (journalDisk(faults));
  const reviews = new ReviewStore(base.store);
  const sent = /** @type {any} */ (await add(reviews, ...send));
  /** @type {Record<string, any>} */
  const reads = {};
  const pages = /** @type {Record<string, (ix: any, cursor?: any) => any>} */ ({
    open: (ix, before) => openThreads(ix, { before }),
    'one starter’s': (ix, before) => openThreads(ix, { before, by: '@critic' }),
    'on some lines': (ix, before) => openThreads(ix, { before, lines: [100, 199] }),
    finished: (ix, before) => finishedThreads(ix, 1, { before }),
    'a thread’s': (ix, before) => threadComments(ix, id(n - 1), { before }),
    'a send’s': (ix, after) => sentComments(ix, sent, { after }),
  });
  for (const [name, find] of Object.entries(pages)) {
    /** @type {number[]} */
    const lengths = [];
    faults.read = (/** @type {any} */ _buffer, /** @type {any} */ _off, /** @type {number} */ length) => lengths.push(length);
    const first = await reviews.page(...AT, (ix) => find(ix));
    if (first.next !== null) await reviews.page(...AT, (ix) => find(ix, first.next));
    reads[name] = { reads: lengths.length, bytes: lengths.reduce((a, b) => a + b, 0) };
  }
  await base.store.close();
  return reads;
}

test('#2217 every page reads as much at 200 threads as at 100,000', async () => {
  const [small, large] = [await readsAt(200), await readsAt(100_000)];
  assert.deepEqual(large, small);
  for (const [name, { reads }] of Object.entries(small)) assert.ok(reads >= 100 && reads <= 300, `${name}: ${reads} reads`);
});
