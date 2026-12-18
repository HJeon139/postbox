// A review read a page at a time by its cursor (#2217; designs/review-cases.md, sheet 9): what the page’s route and
// read_message give, and that a cursor Postbox didn’t make for that review reads nothing.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readMessage as hostRead } from '../server/remote/host/broker-reading.mjs';
import { cursorOf, cursorText, NoPage } from '../server/review-cursor.mjs';
import { reviewPage } from '../server/review-paged.mjs';
import { keysBelow } from '../server/review-pages.mjs';
import { restOf } from '../server/review-working.mjs';
import { readAll } from './review-read-all.mjs';
import { setup } from './review-rereview-fixture.mjs';
import { AT, add, replies, room, starts } from './review-store-fixture.mjs';

const change = (/** @type {string} */ id, /** @type {any} */ to, r = 1) => ({ k: 's', r, ch: [[id, to]] });
/** Every thread of a list, page by page, from a cursor. @param {any} reviews @param {string | null} [from] */
async function walk(reviews, from = null) {
  const pages = [];
  for (let next = from; ; ) {
    const page = await reviewPage(reviews, ...AT, next);
    pages.push(page);
    if (page.next === null) return pages;
    next = page.next;
  }
}
const ids = (/** @type {any[]} */ pages) => pages.flatMap((p) => p.threads.map((/** @type {any} */ t) => t.id));

test('9.1 the draft comes 50 threads a page: the open ones newest first, then those finished on the revision now', async () => {
  const { store, reviews } = await room();
  await add(reviews, ...Array.from({ length: 105 }, (_v, i) => starts(`t${i}`, `${i}`, { p: { line: i + 1 } })));
  await add(reviews, change('t3', { s: 'resolved' }), change('t7', { s: 'resolved' }));
  const pages = await walk(reviews);
  assert.deepEqual(
    pages.map((p) => p.threads.length),
    [50, 50, 3, 2],
  );
  const open = Array.from({ length: 105 }, (_v, i) => `t${104 - i}`).filter((id) => id !== 't3' && id !== 't7');
  assert.deepEqual(ids(pages), [...open, 't7', 't3']);
  const [first] = pages[0].threads;
  assert.deepEqual([first.n, first.status, first.line, first.count, first.said], [104, 'open', 105, 1, [[0, { author: '@critic', text: '104' }]]]);
  await store.close();
});

test('9.2 a thread’s comments come 50 a page, newest first, each with its number, and the next page’s cursor', async () => {
  const { store, reviews } = await room();
  await add(reviews, starts('t1', 'First.'), ...Array.from({ length: 106 }, (_v, i) => replies('t1', `Reply ${i + 1}.`)));
  const [draft] = await walk(reviews);
  assert.deepEqual(
    draft.threads[0].said.map(([i]) => i),
    [0, 105, 106],
  );
  const start = cursorText('it', { kind: 'comments', threadId: 't1', before: 105 });
  const pages = await walk(reviews, start);
  assert.deepEqual(
    pages.map((p) => p.threads[0].said.map(([i]) => i)),
    [Array.from({ length: 50 }, (_v, i) => 55 + i), Array.from({ length: 50 }, (_v, i) => 5 + i), [0, 1, 2, 3, 4]],
  );
  assert.equal(pages[0].threads[0].said[0][1].text, 'Reply 55.');
  assert.deepEqual([pages[0].threads[0].count, pages.at(-1)?.next], [107, null]);
  await store.close();
});

test('9.11 an older revision’s finished threads come 50 a page, newest first', async () => {
  const { store, reviews } = await room();
  await add(reviews, ...Array.from({ length: 120 }, (_v, i) => starts(`t${i}`, `${i}`)));
  await add(reviews, ...Array.from({ length: 120 }, (_v, i) => change(`t${i}`, { s: 'resolved' })));
  store.emit('item.patch', { threadId: AT[0], id: AT[1], patch: { revision: 2 } });
  const pages = await walk(reviews, cursorText('it', { kind: 'revision', revision: 1 }));
  assert.deepEqual(
    pages.map((p) => p.threads.length),
    [50, 50, 20],
  );
  assert.deepEqual(
    ids(pages),
    Array.from({ length: 120 }, (_v, i) => `t${119 - i}`),
  );
  assert.deepEqual(ids(await walk(reviews)), [], 'none is in the draft of revision 2');
  await store.close();
});

test('9.4 a thread that finishes or opens again between pages is on one page at most', async () => {
  const { store, reviews } = await room();
  await add(reviews, ...Array.from({ length: 120 }, (_v, i) => starts(`t${i}`, `${i}`)));
  const first = await reviewPage(reviews, ...AT, null);
  // One on the next page finishes, one already given finishes and opens again: each moves up past every cursor given.
  await add(reviews, change('t30', { s: 'resolved' }), change('t100', { s: 'resolved' }));
  await add(reviews, change('t100', { s: 'open' }));
  const rest = await walk(reviews, first.next);
  const all = [...ids([first]), ...ids(rest)];
  assert.equal(new Set(all).size, all.length, 'none twice');
  assert.ok(!ids(rest).includes('t100'), 't100 was given already, and opening again moved it above the cursor');
  await store.close();
});

test('9.10 a cursor that’s nonsense, malformed, or another review’s, is refused before anything is read', () => {
  const another = cursorText('other', { kind: 'draft', phase: 'open' });
  const made = (/** @type {any[]} */ parts) => Buffer.from(JSON.stringify(parts)).toString('base64url');
  const wrong = [
    another,
    'nonsense',
    'a.b.c',
    '😀',
    'x'.repeat(401),
    42,
    {},
    made(['it', 'draft', 'open']),
    made(['it', 'draft', 'closed', null]),
    made(['it', 'draft', 'open', -1]),
    made(['it', 'draft', 'open', 1.5]),
    made(['it', 'revision', 0, null]),
    made(['it', 'revision', '2', null]),
    made(['it', 'comments', '', null]),
    made(['it', 'thread', 't1', 3]),
    made(['it', 'files', 't1', null]),
    made({ 0: 'it' }),
  ];
  for (const c of wrong) assert.throws(() => cursorOf('it', c), NoPage, JSON.stringify(c));
  assert.deepEqual(cursorOf('it', cursorText('it', { kind: 'revision', revision: 3, before: 9 })), { kind: 'revision', revision: 3, before: 9 });
  assert.deepEqual(cursorOf('it', null), { kind: 'draft', phase: 'open' });
});

test('9.10 a cursor past what the review has is refused, and the review reads on', async () => {
  const { store, reviews } = await room();
  await add(reviews, starts('t1', 'First.'), replies('t1', 'Then.'));
  const refused = [
    cursorText('it', { kind: 'draft', phase: 'open', before: 99 }),
    cursorText('it', { kind: 'revision', revision: 1 }),
    cursorText('it', { kind: 'comments', threadId: 'none' }),
    cursorText('it', { kind: 'comments', threadId: 't1', before: 3 }),
    cursorText('it', { kind: 'thread', threadId: 'none' }),
  ];
  for (const c of refused) await assert.rejects(reviewPage(reviews, ...AT, c), NoPage, c);
  assert.deepEqual(ids([await reviewPage(reviews, ...AT, null)]), ['t1']);
  await store.close();
});

test('#2217 one thread as it is now has its first comment and its newest two', async () => {
  const { store, reviews } = await room();
  await add(reviews, starts('t1', 'First.', { p: { line: 1, quote: 'x' } }), ...['a', 'b', 'c', 'd'].map((x) => replies('t1', x)));
  const page = await reviewPage(reviews, ...AT, cursorText('it', { kind: 'thread', threadId: 't1' }));
  const [t] = page.threads;
  assert.deepEqual([t.id, t.count, t.line, t.quote, t.said.map(([i]) => i), page.next], ['t1', 5, 1, 'x', [0, 3, 4], null]);
  await store.close();
});

test('9.9 an agent reads a long review a page at a time, each page saying how to read the next', async () => {
  const s = setup();
  const critic = s.rt.toolsFor(s.critic.id);
  for (let k = 0; k < 3; k++)
    assert.equal(
      (await critic.review_block({ blockId: 'plan', comments: Array.from({ length: 20 }, (_v, i) => ({ line: 3, text: `Point ${k * 20 + i}.` })) })).ok,
      true,
    );
  for (let i = 0; i < 6; i++) assert.equal((await critic.review_block({ blockId: 'plan', comments: [{ threadId: 'critic-1', text: `More ${i}.` }] })).ok, true);
  const first = await critic.read_message({ id: 'plan' });
  assert.equal(first.ok, true);
  assert.equal(first.message.match(/^Comments on /gm)?.length, 50, 'the draft’s first page');
  const next = first.message.match(/More: read_message \{ id: "([^"]+)", cursor: "([^"]+)" \}/);
  assert.ok(next, first.message);
  const second = await critic.read_message({ id: next[1], cursor: next[2] });
  assert.match(second.message, /^it_\w+, revision 1: the threads its draft shows\./);
  const all = await readAll(critic, 'plan');
  for (let i = 0; i < 60; i++) assert.match(all.message, new RegExp(`Point ${i}\\.`));
  for (let i = 0; i < 6; i++) assert.match(all.message, new RegExp(`More ${i}\\.`));
  assert.match(all.message, /4 more comments in it: read_message \{ id: "it_\w+", cursor: "[\w-]+" \}/);
});

test('9.10 an agent’s cursor that isn’t one of the review’s pages is refused, and says what to send', async () => {
  const s = setup();
  const critic = s.rt.toolsFor(s.critic.id);
  assert.equal((await critic.review_block({ blockId: 'plan', comments: [{ line: 3, text: 'One.' }] })).ok, true);
  const other = cursorText('it_other', { kind: 'draft', phase: 'open' });
  for (const cursor of ['nonsense', other]) {
    const r = await critic.read_message({ id: 'plan', cursor });
    assert.deepEqual([r.ok, r.message], [false, new NoPage().message]);
  }
});

test('9.12 a host with the laptop away gives a review’s first page, and says a cursor’s page needs Postbox', () => {
  const snap = { home: 'th', threads: [{ id: 'th', items: [{ id: 'it_r', blockId: 'plan', line: 'A review', text: 'The first page.' }] }] };
  assert.deepEqual(hostRead(snap, { id: 'plan' }), { ok: true, text: 'The first page.' });
  const r = hostRead(snap, { id: 'plan', cursor: cursorText('it_r', { kind: 'draft', phase: 'open', before: 3 }) });
  assert.equal(r.ok, false);
  assert.match(r.text, /needs Postbox connected.*read_message \{ id: "it_r" \} has its first page here/);
});

test('#2217 an app review’s item says the highest region any thread was on, finished ones too, so the page numbers the next without them', async () => {
  const { store, reviews } = await room();
  const region = { x: 0, y: 0, w: 1, h: 1, width: 10, height: 10, version: 1 };
  await add(reviews, starts('t1', 'One.', { p: { anchor: 'region 7', region } }), starts('t2', 'Two.', { p: { anchor: 'region 2', region } }));
  await add(reviews, change('t1', { s: 'resolved' }));
  assert.equal(store.item(...AT).review.regions, 7);
  await add(reviews, change('t2', { p: { anchor: 'region 9', region } }));
  assert.equal(store.item(...AT).review.regions, 9);
  await store.close();
});

test('5.8, #2217 a page looks at its own threads, from the newest, not at every thread of its list', async () => {
  const { store, reviews } = await room();
  for (let k = 0; k < 10_000; k += 1_000) await add(reviews, ...Array.from({ length: 1_000 }, (_v, i) => starts(`t${k + i}`, 'x')));
  await add(reviews, ...Array.from({ length: 500 }, (_v, i) => change(`t${i * 7}`, { s: 'resolved' })));
  let looked = 0;
  const page = await reviews.page(...AT, (index) => {
    const { threads, next } = keysBelow(index, index.open, 50, undefined, () => ++looked > 0);
    const after = keysBelow(index, index.open, 50, next ?? undefined, () => ++looked > 0);
    return { entries: [...threads, ...after.threads].map((t) => ({ id: t.id, comments: [] })), next: after.next };
  });
  assert.equal(page.entries.length, 100);
  assert.equal(new Set(page.entries.map((e) => e.id)).size, 100);
  assert.equal(page.entries[0].id, 't9999');
  assert.ok(looked <= 110, `${looked} threads looked at for two pages`);
  await store.close();
});

test('#2217 what an app review’s change asks of its regions comes from the index’s regions, not from every thread', async () => {
  const { store, reviews } = await room();
  const region = { x: 0, y: 0, w: 1, h: 1, width: 10, height: 10, version: 1 };
  await add(reviews, ...Array.from({ length: 300 }, (_v, i) => starts(`t${i}`, 'x')), starts('r1', 'Here.', { p: { anchor: 'region 1', region } }));
  await add(reviews, starts('r2', 'There.', { p: { anchor: 'region 2', region: { ...region, x: 5 } } }), change('r2', { s: 'outdated', x: ['gone', 0] }));
  await reviews.page(...AT, (index) => {
    index.threads.values = () => {
      throw new Error('every thread was read');
    };
    const rest = restOf(index, true);
    assert.deepEqual(
      rest.regions.map((/** @type {any} */ p) => p.anchor),
      ['region 1'],
    );
    assert.equal(restOf(index, false).regions.length, 0);
    return { entries: [], next: null };
  });
  await store.close();
});

test('9.9 a draft whose revision has only deleted threads finished on it offers no empty page after its open ones', async () => {
  const { store, reviews } = await room();
  await add(reviews, starts('t1', 'Open.'), starts('t2', 'Gone.'));
  await add(reviews, change('t2', { s: 'deleted' }));
  const pages = await walk(reviews);
  assert.deepEqual(
    pages.map((p) => p.threads.length),
    [1],
  );
  await store.close();
});

test('9.10 a thread deleted between pages says so to an agent that sends its cursor as given', async () => {
  const { store, reviews } = await room();
  await add(reviews, starts('t1', 'First.'), ...Array.from({ length: 60 }, (_v, i) => replies('t1', `${i}`)));
  const { next } = await reviewPage(reviews, ...AT, cursorText('it', { kind: 'comments', threadId: 't1' }));
  await add(reviews, change('t1', { s: 'deleted' }));
  await assert.rejects(reviewPage(reviews, ...AT, next), (e) => e instanceof NoPage && /t1 was deleted/.test(e.message));
  await store.close();
});

test('5.8, #2217 once most of a list has left it, a page no longer looks at where they were', async () => {
  const { store, reviews } = await room();
  for (let k = 0; k < 10_000; k += 1_000) await add(reviews, ...Array.from({ length: 1_000 }, (_v, i) => starts(`t${k + i}`, 'x')));
  // Read once, so the open list’s order is made before most of it leaves.
  await reviewPage(reviews, ...AT, null);
  for (let k = 0; k < 9_990; k += 500)
    await add(reviews, ...Array.from({ length: Math.min(500, 9_990 - k) }, (_v, i) => change(`t${k + i}`, { s: 'resolved' })));
  const page = await reviews.page(...AT, (index) => {
    const { threads, next } = keysBelow(index, index.open, 50, undefined);
    // Every place in the order a page may pass, those of threads that left the list too.
    assert.ok(index.orderOf(index.open).places <= 2 * index.open.size + 64, `${index.orderOf(index.open).places} places for ${index.open.size} threads`);
    return { entries: threads.map((t) => ({ id: t.id, comments: [] })), next };
  });
  assert.equal(page.entries.length, 10);
  await store.close();
});

test('5.8, #2217 the newest half of a list leaving it, as recent threads are resolved, leaves a page no places to pass', async () => {
  const { store, reviews } = await room();
  for (let k = 0; k < 10_000; k += 1_000) await add(reviews, ...Array.from({ length: 1_000 }, (_v, i) => starts(`t${k + i}`, 'x')));
  await reviewPage(reviews, ...AT, null);
  for (let k = 5_000; k < 10_000; k += 500) await add(reviews, ...Array.from({ length: 500 }, (_v, i) => change(`t${k + i}`, { s: 'resolved' })));
  await reviews.page(...AT, (index) => {
    assert.equal(index.orderOf(index.open).places, index.open.size, 'a place for each thread in the list, and none for those that left');
    return { entries: [], next: null };
  });
  const [first] = (await walk(reviews)).map((p) => p.threads.map((/** @type {any} */ t) => t.id));
  assert.equal(first[0], 't4999');
  await store.close();
});
