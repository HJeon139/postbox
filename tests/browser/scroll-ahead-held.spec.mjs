// What holds as a range lands above what’s loaded (#2101, scroll-ahead.spec.mjs): the line you read, when an item above
// the view changes height in the same step; Home, which doesn’t wait for the load; and the node of the item that was
// first, whose speaker line changes in place. Each was found in review of the change that joins a range in place.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';
import { atRest, COUNT, heldAbove, loadedCount, open, upUntilAsked } from './scroll-ahead-fixture.mjs';

// Tracing is off: its snapshot of the page at each action lays out what the browser skips, in a room this long.
test.use({ trace: 'off' });

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('scroll-ahead-held');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

test('#2101 a range that lands as an item above the view grows leaves the line you read where it is', async ({ page }) => {
  const t = await open(app, page, 'Lands as one grows');
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  expect(above.seen()).toBe(1);
  await atRest(page);
  // The item at the middle of the view, and a mounted one above the view that is about to grow.
  const marks = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    const items = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('#main > .item')]);
    w.midNode = items.find((n) => n.getBoundingClientRect().bottom > innerHeight / 2);
    const grows = items.filter((n) => n.getBoundingClientRect().bottom < 0).at(-1);
    return { top: w.midNode.getBoundingClientRect().top, mid: w.midNode.dataset.key, grows: grows?.dataset.key ?? null };
  });
  expect(marks.grows, 'a mounted item above the view').not.toBeNull();
  const had = await loadedCount(page, t);
  // The range lands and the item above grows by 30 paragraphs, in one step: the view owes a correction for the growth
  // when the landing moves the page for its own.
  above.letGo();
  arrange.setItem(app.rt, t.id, marks.grows, { text: Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1} of a reply that grew.`).join('\n\n') });
  await expect.poll(() => loadedCount(page, t), { message: 'the range above is placed' }).toBeGreaterThan(had);
  await synced(page, app);
  await settled(page);
  const after = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    return { same: w.midNode.isConnected, top: w.midNode.getBoundingClientRect().top };
  });
  expect(after.same, `item ${marks.mid} is still on the page`).toBe(true);
  expect(Math.abs(after.top - marks.top), `item ${marks.mid} moved, in px`).toBeLessThan(2);
});

test('#2101 Home shows the first item at once while the range above is still in flight, and stays there when it lands', async ({ page }) => {
  const t = await open(app, page, 'Home in flight');
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  expect(above.seen()).toBe(1);
  const first = app.store.items(t.id)[0].id;
  await page.keyboard.press('Home');
  // The range above is still held: the first items are the ones kept since the room opened, with no load to wait for.
  await page.waitForFunction((k) => (document.querySelector(`#main > [data-key="${k}"]`)?.getBoundingClientRect().bottom ?? -1) > 0, first, {
    polling: 'raf',
    timeout: 2000,
  });
  expect(above.seen(), 'no load was asked for behind the one in flight').toBe(1);
  // The held range lands on a list it was no part of: it’s let go, and the latest range isn’t loaded in its place.
  const latest = [];
  page.on('request', (r) => {
    if (/\/items\?limit=/.test(r.url())) latest.push(r.url());
  });
  above.letGo();
  await expect.poll(() => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.ranges.get(id)?.loads, t.id)).toBe(0);
  await synced(page, app);
  await settled(page);
  expect(latest, 'loads of the latest range').toEqual([]);
  expect(await page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.state.items[id][0].id, t.id)).toBe(first);
  await expect(page.locator(`#main > [data-key="${first}"]`)).toBeInViewport();
});

for (const kind of /** @type {const} */ (['agent', 'user']))
  test(`#2101 the item that was first loses the speaker line it no longer needs when a range lands above it (${kind})`, async ({ page }) => {
    // The first item the room opens with and the one before it: two parts of one reply, or two messages of yours, so
    // the later one names its speaker only while nothing is loaded above it.
    const t = await open(app, page, 'Speaker line', (t) => {
      const list = app.store.items(t.id);
      for (const it of [list[COUNT - 201], list[COUNT - 200]])
        arrange.setItem(app.rt, t.id, it.id, {
          kind,
          handle: kind === 'agent' ? 'researcher' : undefined,
          sessionId: kind === 'agent' ? 'se_none' : undefined,
          text: `Part of one reply, ${it.id}.`,
        });
    });
    const first = app.store.items(t.id)[COUNT - 200].id;
    const above = await heldAbove(page);
    // Up to the top of what’s loaded, with the range above held: the first loaded item is on the page.
    await page.waitForFunction(
      (k) => {
        scrollBy(0, -600);
        return !!document.querySelector(`#main > [data-key="${k}"]`) && scrollY < 400;
      },
      first,
      { polling: 'raf' },
    );
    const before = await page.evaluate((k) => {
      const w = /** @type {any} */ (window);
      w.firstNode = document.querySelector(`#main > [data-key="${k}"]`);
      return { line: !!w.firstNode.querySelector(':scope > .who') };
    }, first);
    expect(before.line, 'with nothing above it, it names its speaker').toBe(true);
    const had = await loadedCount(page, t);
    above.letGo();
    await expect.poll(() => loadedCount(page, t), { message: 'the range above is placed' }).toBeGreaterThan(had);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const after = await page.evaluate((k) => {
      const w = /** @type {any} */ (window);
      const now = document.querySelector(`#main > [data-key="${k}"]`);
      return { same: now === w.firstNode, line: !!now?.querySelector(':scope > .who') };
    }, first);
    expect(after.line, 'after the other part of its reply, it has no line of its own').toBe(false);
    // An agent’s reply changes its line in place and keeps its node; a message of yours is drawn again (speaker-who.mjs).
    expect(after.same, 'whether it is the node it was').toBe(kind === 'agent');
  });

test('#2101 a scroll the view hasn’t heard of yet is kept when a range lands above in the same task', async ({ page }) => {
  const t = await open(app, page, 'An unheard scroll');
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  await atRest(page);
  // You scroll up 120 px in the very task the range lands in: the scroll’s event comes a frame later, after the page
  // has moved itself by what the range took. The move is the page’s; the 120 px are still yours.
  const top = await page.evaluate(async () => {
    const w = /** @type {any} */ (window);
    const { client } = await import('/app/js/client.mjs');
    w.midNode = [...document.querySelectorAll('#main > .item')].find((n) => n.getBoundingClientRect().bottom > innerHeight / 2);
    const emit = client.emit.bind(client);
    client.emit = (/** @type {any} */ ch) => {
      if (ch.type === 'range' && ch.data.how === 'before') scrollBy(0, -120);
      emit(ch);
    };
    return w.midNode.getBoundingClientRect().top;
  });
  const had = await loadedCount(page, t);
  above.letGo();
  await expect.poll(() => loadedCount(page, t), { message: 'the range above is placed' }).toBeGreaterThan(had);
  await synced(page, app);
  await settled(page);
  const after = await page.evaluate(() => /** @type {any} */ (window).midNode.getBoundingClientRect().top);
  expect(Math.abs(after - top - 120), `the item moved ${after - top} px down the view, for a scroll of 120 px up`).toBeLessThan(2);
});
