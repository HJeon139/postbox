// Scrolling up a long room doesn’t stop at the top of what the page has loaded (#2101). The next range was asked for
// only once the window had mounted the first loaded item and the view was within two screens of it, so a load slower
// than the scroll left the view at a wall, and each range landed as a rebuild that drew every mounted item again. Here
// the range’s request is held behind a latch, never a timer: it must go out while screens of loaded items are still
// above the view, and what’s on the page must stay the same nodes, in the same place, when it lands.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';
import { atRest, heldAbove, loadedCount, open, upUntilAsked } from './scroll-ahead-fixture.mjs';

// Tracing is off: its snapshot of the page at each action lays out what the browser skips, in a room this long.
test.use({ trace: 'off' });

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('scroll-ahead');
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** How many screens of loaded items must still be above the view when the next range is asked for. */
const AHEAD_SCREENS = 4;

test('#2101 the next range is asked for while screens of loaded items are still above the view', async ({ page }) => {
  await open(app, page, 'Asked ahead');
  const above = await heldAbove(page);
  // Up by the wheel, a third of a screen at a time, until the page asks for the range above.
  await upUntilAsked(page, above);
  expect(above.seen(), 'the range above was asked for').toBe(1);
  const left = await page.evaluate(() => {
    const first = /** @type {HTMLElement} */ (document.querySelector('#main > .item'));
    return (first.getBoundingClientRect().top + scrollY) / innerHeight;
  });
  expect(left, `screens of loaded items above the mounted range when it was asked for`).toBeGreaterThan(AHEAD_SCREENS);
  above.letGo();
});

test('#2101 a range that lands above leaves what’s on the page as it is: the same nodes, where they were', async ({ page }) => {
  const t = await open(app, page, 'Lands in place');
  const above = await heldAbove(page);
  await upUntilAsked(page, above);
  expect(above.seen()).toBe(1);
  // The view at rest, then the item at its middle: its node and where it sits.
  await atRest(page);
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
  await open(app, page, 'Opens and waits');
  // Two frames at rest, then a turn of the wheel down, which goes nowhere at the end: the window has had its say.
  await page.mouse.wheel(0, 300);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  expect(
    asked.filter((q) => q.includes('before=')),
    'no range above was asked for',
  ).toEqual([]);
  expect(asked.length, 'the one load the room opened with').toBe(1);
});

test('#2101 a room of one-line replies, whose opening range is shorter than the view, asks for no range above as it opens', async ({ page }) => {
  // 250 one-line replies from one agent: the 40 items the window opens with don’t fill the view and its margins, so
  // it mounts more of what’s loaded at once. That growth is the page’s own, not a move of the view toward the top.
  const projectId = /** @type {any} */ (Object.values(app.store.state.projects)[0]).id;
  const t = app.rt.createThread({ projectId, title: 'One line each', personaIds: [] });
  for (let i = 0; i < 250; i++) arrange.post(app.rt, t.id, { kind: 'agent', handle: 'researcher', sessionId: 'se_none', text: `Line ${i}.` });
  const asked = [];
  page.on('request', (r) => r.url().includes('/items?') && asked.push(new URL(r.url()).search));
  await page.goto(`${app.origin}/#/t/${t.id}`);
  await synced(page, app);
  await expect(page.locator('#main > .item').last()).toBeVisible();
  await atRest(page);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await synced(page, app);
  expect(asked, 'the one load the room opened with').toHaveLength(1);
  // And it still asks ahead once the view moves up.
  await page.mouse.move(640, 400);
  for (let i = 0; i < 40 && asked.length < 2; i++) {
    await page.mouse.wheel(0, -300);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
  }
  expect(asked[1], 'the range above, asked for after a scroll up').toContain('before=');
});

test('#2101 down from the first items, the range below is asked for ahead too, and lands with the page as it is', async ({ page }) => {
  const t = await open(app, page, 'Down from the top');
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
  await atRest(page);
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
