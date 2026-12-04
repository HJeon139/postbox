// Scrolling up a long room doesn’t stop at the top of what the page has loaded (#2101). The next range was asked for
// only once the window had mounted the first loaded item and the view was within two screens of it, so a load slower
// than the scroll left the view at a wall, and each range landed as a rebuild that drew every mounted item again. Here
// the range’s request is held behind a latch, never a timer: it must go out while screens of loaded items are still
// above the view, and what’s on the page must stay the same nodes, in the same place, when it lands.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

// Tracing is off: its snapshot of the page at each action lays out what the browser skips, in a room this long.
test.use({ trace: 'off' });

const COUNT = 3000;
/** How many screens of loaded items must still be above the view when the next range is asked for. */
const AHEAD_SCREENS = 4;

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('scroll-ahead');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** A room of COUNT items, open at its end, with keys and the wheel going to the page. arranged: changes to it before it opens. */
async function open(page, title, arranged = (/** @type {any} */ _t) => {}) {
  const projectId = /** @type {any} */ (Object.values(app.store.state.projects)[0]).id;
  const t = app.rt.createThread({ projectId, title, personaIds: [] });
  seedBigRoom(app.store, t.id, { count: COUNT });
  arranged(t);
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  const last = app.store.items(t.id).at(-1).id;
  await page.waitForFunction((k) => !!document.querySelector(`#main > [data-key="${k}"]`), last, { polling: 'raf' });
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.mouse.move(640, 400);
  return t;
}

/** Holds each load of the range above until let go, and says how many were asked for. */
async function heldAbove(page) {
  const waiting = [];
  let seen = 0;
  await page.route('**/api/threads/*/items?before=*', async (route) => {
    seen++;
    await new Promise((go) => waiting.push(go));
    await route.continue();
  });
  return {
    seen: () => seen,
    letGo: () => {
      for (const go of waiting.splice(0)) go(undefined);
    },
  };
}

/** How many items the page holds of the open room. */
const loadedCount = (page, t) => page.evaluate(async (id) => (await import('/app/js/client.mjs')).client.state.items[id].length, t.id);

test('#2101 the next range is asked for while screens of loaded items are still above the view', async ({ page }) => {
  await open(page, 'Asked ahead');
  const above = await heldAbove(page);
  // Up by the wheel, a third of a screen at a time, until the page asks for the range above.
  for (let i = 0; i < 400 && !above.seen(); i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  expect(above.seen(), 'the range above was asked for').toBe(1);
  const left = await page.evaluate(() => {
    const first = /** @type {HTMLElement} */ (document.querySelector('#main > .item'));
    return (first.getBoundingClientRect().top + scrollY) / innerHeight;
  });
  expect(left, `screens of loaded items above the mounted range when it was asked for`).toBeGreaterThan(AHEAD_SCREENS);
  above.letGo();
});

test('#2101 a range that lands above leaves what’s on the page as it is: the same nodes, where they were', async ({ page }) => {
  const t = await open(page, 'Lands in place');
  const above = await heldAbove(page);
  for (let i = 0; i < 400 && !above.seen(); i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  expect(above.seen()).toBe(1);
  // The view at rest, then the item at its middle: its node and where it sits.
  await page.waitForFunction(
    () => {
      const w = /** @type {any} */ (window);
      const was = w.restY;
      w.restY = scrollY;
      return was === scrollY;
    },
    null,
    { polling: 'raf' },
  );
  const before = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    // The first item that reaches below the middle: the one across it, or, with the middle in the gap between two, the next.
    w.midNode = [...document.querySelectorAll('#main > .item')].find((n) => n.getBoundingClientRect().bottom > innerHeight / 2);
    w.mounted = new Map([...document.querySelectorAll('#main > .item')].map((n) => [/** @type {HTMLElement} */ (n).dataset.key, n]));
    return { top: w.midNode?.getBoundingClientRect().top ?? Number.NaN, key: w.midNode?.dataset.key ?? null };
  });
  expect(before.top, 'an item at the middle of the view, on screen').toBeLessThan(900);
  const had = await loadedCount(page, t);
  above.letGo();
  await expect.poll(() => loadedCount(page, t), { message: 'the range above is placed' }).toBeGreaterThan(had);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const after = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    const now = /** @type {HTMLElement[]} */ ([...document.querySelectorAll('#main > .item')]);
    return {
      sameNode: w.midNode.isConnected,
      top: w.midNode.getBoundingClientRect().top,
      // The items on the page then and now that are no longer the node they were: drawn again.
      redrawn: now.filter((n) => w.mounted.has(n.dataset.key) && w.mounted.get(n.dataset.key) !== n).length,
      stayed: now.filter((n) => w.mounted.get(n.dataset.key) === n).length,
    };
  });
  expect(after.sameNode, `item ${before.key} is the node it was`).toBe(true);
  expect(after.stayed, 'items stayed on the page').toBeGreaterThan(5);
  // The one that was first in the list is drawn again only if its speaker line can’t change in place (a message of yours).
  expect(after.redrawn, 'items on the page drawn again').toBeLessThanOrEqual(1);
  expect(Math.abs(after.top - before.top), 'and it sits where it sat').toBeLessThan(1);
});

test('#2101 a room that opens at its end asks for no range above until the view moves up', async ({ page }) => {
  const asked = [];
  page.on('request', (r) => r.url().includes('/items?') && asked.push(new URL(r.url()).search));
  await open(page, 'Opens and waits');
  // Two frames at rest, then a turn of the wheel down, which goes nowhere at the end: the window has had its say.
  await page.mouse.wheel(0, 300);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(
    asked.filter((q) => q.includes('before=')),
    'no range above was asked for',
  ).toEqual([]);
  expect(asked.length, 'the one load the room opened with').toBe(1);
});

test('#2101 a range that lands as an item above the view grows leaves the line you read where it is', async ({ page }) => {
  const t = await open(page, 'Lands as one grows');
  const above = await heldAbove(page);
  for (let i = 0; i < 400 && !above.seen(); i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  expect(above.seen()).toBe(1);
  await page.waitForFunction(
    () => {
      const w = /** @type {any} */ (window);
      const was = w.restY;
      w.restY = scrollY;
      return was === scrollY;
    },
    null,
    { polling: 'raf' },
  );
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
  const t = await open(page, 'Home in flight');
  const above = await heldAbove(page);
  for (let i = 0; i < 400 && !above.seen(); i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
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

test('#2101 the item that was first keeps its node when a range lands above it, and loses the speaker line it no longer needs', async ({ page }) => {
  // The first item the room opens with and the one before it: two parts of one agent’s reply, so the later one names
  // its speaker only while nothing is loaded above it.
  const t = await open(page, 'Speaker line', (t) => {
    const list = app.store.items(t.id);
    for (const it of [list[COUNT - 201], list[COUNT - 200]])
      arrange.setItem(app.rt, t.id, it.id, { kind: 'agent', handle: 'researcher', sessionId: 'se_none', text: `Part of one reply, ${it.id}.` });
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
  expect(after.same, 'and it is the node it was, not one drawn in its place').toBe(true);
});

test('#2101 down from the first items, the range below is asked for ahead too, and lands with the page as it is', async ({ page }) => {
  const t = await open(page, 'Down from the top');
  const first = app.store.items(t.id)[0].id;
  await page.keyboard.press('Home');
  await page.waitForFunction((k) => !!document.querySelector(`#main > [data-key="${k}"]`) && scrollY < 5, first, { polling: 'raf' });
  const waiting = [];
  let seen = 0;
  await page.route('**/api/threads/*/items?after=*', async (route) => {
    seen++;
    await new Promise((go) => waiting.push(go));
    await route.continue();
  });
  for (let i = 0; i < 400 && !seen; i++) {
    await page.mouse.wheel(0, 300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  expect(seen, 'the range below was asked for').toBe(1);
  const left = await page.evaluate(() => {
    const last = /** @type {HTMLElement} */ ([...document.querySelectorAll('#main > .item')].at(-1));
    const main = /** @type {HTMLElement} */ (document.querySelector('#main'));
    return (main.getBoundingClientRect().bottom - last.getBoundingClientRect().bottom) / innerHeight;
  });
  expect(left, 'screens of loaded items below the mounted range when it was asked for').toBeGreaterThan(AHEAD_SCREENS);
  await page.waitForFunction(
    () => {
      const w = /** @type {any} */ (window);
      const was = w.restY;
      w.restY = scrollY;
      return was === scrollY;
    },
    null,
    { polling: 'raf' },
  );
  const before = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    w.midNode = [...document.querySelectorAll('#main > .item')].find((n) => n.getBoundingClientRect().bottom > innerHeight / 2);
    return { top: w.midNode.getBoundingClientRect().top, tall: document.documentElement.scrollHeight };
  });
  const had = await loadedCount(page, t);
  for (const go of waiting.splice(0)) go(undefined);
  await expect.poll(() => loadedCount(page, t), { message: 'the range below is placed' }).toBeGreaterThan(had);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const after = await page.evaluate(() => {
    const w = /** @type {any} */ (window);
    return { same: w.midNode.isConnected, top: w.midNode.getBoundingClientRect().top, tall: document.documentElement.scrollHeight };
  });
  expect(after.same, 'the item at the middle is the node it was').toBe(true);
  expect(Math.abs(after.top - before.top), 'where it sat').toBeLessThan(1);
  expect(after.tall, 'and the page is taller by the items that joined below').toBeGreaterThan(before.tall);
});
