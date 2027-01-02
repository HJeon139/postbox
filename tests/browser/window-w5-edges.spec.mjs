// This spec checks the transcript window’s W5 (#866) at the top of what the page has loaded: Alt+↑ one press at a time
// keeps focus on each item above as the load there lands and draws the first loaded item again, a jump to that item
// keeps focus there too, focus the person moved to the composer meanwhile stays there, and Alt+↑ waits on the load
// above while items arrive, then every mounted item’s place is right. Beside window-w5.spec.mjs, which is at its size.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room = '';
test.beforeAll(async () => {
  app = await startPostbox('window-w5-edges');
  const projectId = /** @type {any} */ (Object.values(app.rt.store.state.projects)[0]).id;
  room = app.rt.createThread({ projectId, title: '3000 items', personaIds: [] }).id;
  // Many times a load of items (200, window-limits.mjs), so the page holds only the latest of it.
  seedBigRoom(app.store, room, { count: 3000 });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** Opens the conversation with the window on, its default. @param {any} page */
async function open(page) {
  await page.goto(`${app.origin}/#/t/${room}`);
  await synced(page, app, 15_000);
  await expect(page.locator('#main > .item:not([hidden])').last()).toBeVisible();
  await settled(page);
}

/** The ids of the conversation’s items, in order, as the server numbers them. */
const ids = () => app.store.items(room).map((/** @type {any} */ it) => it.id);
/** @param {any} page */
const focusedKey = (page) => page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement?.closest('#main > [data-key]'))?.dataset.key);
/** @param {any} page @param {string} key */
const item = (page, key) => page.locator(`#main > [data-key="${key}"]`);

/** Every mounted article says its place among all the conversation’s items, and how many there are. @param {any} page */
async function expectPlaces(page) {
  const all = ids();
  const index = new Map(all.map((k, i) => [k, i]));
  const rows = await page
    .locator('#main > [role="article"]:not([hidden])')
    .evaluateAll((ns) => ns.map((n) => ({ key: n.getAttribute('data-key'), at: n.getAttribute('aria-posinset'), of: n.getAttribute('aria-setsize') })));
  expect(rows.length, 'articles are mounted').toBeGreaterThan(0);
  for (const r of rows) {
    expect.soft(r.at, `${r.key}’s place`).toBe(String((index.get(r.key ?? '') ?? -2) + 1));
    expect.soft(r.of, `${r.key}’s set size`).toBe(String(all.length));
  }
}

/** The id of the first item the page has loaded. @param {any} page */
const firstLoaded = (page) => page.evaluate((t) => import('/app/js/client.mjs').then((m) => m.itemsOf(t)[0].id), room);
/** Jumps to an item as ⌃J does, and waits for it to take focus. @param {any} page @param {string} key */
async function jumpTo(page, key) {
  await page.evaluate((k) => import('/app/js/needs-nav.mjs').then((m) => void m.focusItem(k)), key);
  await expect(item(page, key)).toBeFocused();
}

/**
 * Holds every load above what the page has loaded until `release` is called; `held` counts those asked for.
 * @param {any} page
 */
async function holdLoadsAbove(page) {
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((r) => (release = () => r(undefined)));
  const hold = { held: 0, release: () => release() };
  await page.route(
    (/** @type {URL} */ u) => u.pathname.endsWith('/items') && u.searchParams.has('before'),
    async (/** @type {any} */ route) => {
      hold.held++;
      await gate;
      await route.continue();
    },
  );
  return hold;
}

test('#866 a jump to the first loaded item keeps focus there when the load above it lands', async ({ page }) => {
  await open(page);
  const loaded = await firstLoaded(page);
  await jumpTo(page, loaded);
  // The load above joins the range, and the item that was first now follows another one: it’s drawn again.
  await expect.poll(() => firstLoaded(page), { message: 'the load above lands' }).not.toBe(loaded);
  await settled(page);
  await expect(item(page, loaded), 'focus stays on the item').toBeFocused();
});

test('#866 focus the person moved to the composer stays there when the load above draws the first item again', async ({ page }) => {
  await open(page);
  const loaded = await firstLoaded(page);
  const hold = await holdLoadsAbove(page);
  await jumpTo(page, loaded);
  await expect.poll(() => hold.held, { message: 'the window asks for the items above' }).toBeGreaterThan(0);
  const before = await item(page, loaded).elementHandle();
  // The person goes on to the composer while the load waits: the item no longer has focus when it’s drawn again.
  await page.locator('#composer-input').click();
  await expect(page.locator('#composer-input')).toBeFocused();
  hold.release();
  await expect.poll(() => firstLoaded(page), { message: 'the load above lands' }).not.toBe(loaded);
  await settled(page);
  expect(await before?.evaluate((n) => n.isConnected), 'the item was drawn again, in a new node').toBe(false);
  await expect(item(page, loaded)).toHaveCount(1);
  await expect(page.locator('#composer-input'), 'focus stays in the composer').toBeFocused();
});

test('#866 Alt+↑ one press at a time through the top of what’s loaded keeps focus on each item above it (RV10)', async ({ page }) => {
  await open(page);
  const all = ids();
  const loaded = await firstLoaded(page);
  const at = all.indexOf(loaded);
  expect(at, 'the page holds only the latest items').toBeGreaterThan(4);
  const hold = await holdLoadsAbove(page);
  await jumpTo(page, all[at + 1]);
  // Onto the first loaded item, while the window’s own load above waits.
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => focusedKey(page), { message: 'press 1 reaches the first loaded item' }).toBe(loaded);
  await expect.poll(() => hold.held, { message: 'the window asks for the items above' }).toBeGreaterThan(0);
  // The load lands with focus on the item that was first, which now follows another one.
  hold.release();
  await expect.poll(() => firstLoaded(page), { message: 'the load above lands' }).not.toBe(loaded);
  await settled(page);
  expect(await focusedKey(page), 'focus stays on it as it’s drawn again').toBe(loaded);
  for (let k = 1; k <= 3; k++) {
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => focusedKey(page), { message: `press ${k + 1} reaches the item ${k} above it` }).toBe(all[at - k]);
    await settled(page);
  }
});

test('#866 Alt+↑ past what’s loaded waits for the load above, and items that arrive meanwhile leave every place right (RV1)', async ({ page }) => {
  await open(page);
  const loaded = await firstLoaded(page);
  const above = ids()[ids().indexOf(loaded) - 1];
  // Every load above what the page holds waits until the items below have arrived.
  const hold = await holdLoadsAbove(page);
  await jumpTo(page, loaded);
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => hold.held, { message: 'Alt+↑ waits on a load above' }).toBeGreaterThan(0);
  for (let k = 1; k <= 3; k++) arrange.post(app.rt, room, { kind: 'user', text: `Arrived while loading, ${k}.` });
  await synced(page, app);
  expect(await focusedKey(page), 'focus waits on the item until the load lands').toBe(loaded);
  hold.release();
  await expect.poll(() => focusedKey(page), { message: 'Alt+↑ reaches the item above, once loaded' }).toBe(above);
  await expect(item(page, above)).toBeInViewport();
  await settled(page);
  await expectPlaces(page);
});
