// What a review’s page and its item’s first page cost (#2217; designs/review-cases.md, row 5.8; the scaling bound): each
// looks at its own threads, from the newest end of its list, whatever the review’s history, and an app review’s change
// reads the regions still marked.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reviewPage } from '../server/review-paged.mjs';
import { keysBelow } from '../server/review-pages.mjs';
import { partOf } from '../server/review-part.mjs';
import { restOf } from '../server/review-working.mjs';
import { AT, add, room, starts } from './review-store-fixture.mjs';

const change = (/** @type {string} */ id, /** @type {any} */ to, r = 1) => ({ k: 's', r, ch: [[id, to]] });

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
  assert.equal((await reviewPage(reviews, ...AT, null)).threads[0].id, 't4999');
  await store.close();
});

test('#2217 the item’s first page, made at every change, takes its 20 from the newest ends, not from every thread of the draft', async () => {
  const { store, reviews } = await room();
  for (let k = 0; k < 6_000; k += 1_000) await add(reviews, ...Array.from({ length: 1_000 }, (_v, i) => starts(`t${k + i}`, 'x')));
  for (let k = 0; k < 5_000; k += 500) await add(reviews, ...Array.from({ length: 500 }, (_v, i) => change(`t${k + i}`, { s: 'resolved' })));
  await reviews.read(...AT, async ({ index }) => {
    // Its orders are made; from here a first page reads none of its lists whole.
    for (const list of [index.open, index.finished.get(1)]) {
      index.orderOf(list);
      list.values = () => {
        throw new Error('a whole list was read');
      };
    }
    const part = await partOf(index, 1, async (spans) => spans.map(() => ({ author: '@critic', text: 'x' })));
    assert.equal(part.first.length, 20);
    assert.equal(part.counts.draft, 6_000);
  });
  await store.close();
});
