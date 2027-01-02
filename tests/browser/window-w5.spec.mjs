// This spec checks the transcript window’s W5 (#866): in a room the window holds, each mounted item is an article
// that says its place among all the conversation’s items, as the server numbers them, and keeps it as the range moves,
// items arrive and a reply is replaced. Alt+↑/↓, Home and End on an item reach items not mounted or loaded yet, and
// nothing moves without a key. Adapted from the cases of the first W5 branch (`feat/866-w5`).

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
// Many times a load of items (200, window-limits.mjs), so the page holds only a range of it.
const COUNT = 3000;
// Just over the window’s ceiling (240), so the window holds it, and small enough to mount whole with the window off.
const JUST_OVER = 300;

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
let room = '';
let small = '';
let gaps = '';
let forms = '';
test.beforeAll(async () => {
  app = await startPostbox('window-w5');
  const projectId = /** @type {any} */ (Object.values(app.rt.store.state.projects)[0]).id;
  const seeded = (/** @type {string} */ title, /** @type {number} */ count) => {
    const id = app.rt.createThread({ projectId, title, personaIds: [] }).id;
    seedBigRoom(app.store, id, { count });
    return id;
  };
  room = seeded(`${COUNT} items`, COUNT);
  small = seeded(`${JUST_OVER} items`, JUST_OVER);
  gaps = seeded(`${JUST_OVER} items, one replaced`, JUST_OVER);
  const asker = app.rt.createPersona({ handle: 'asker' });
  forms = app.rt.createThread({ projectId, title: 'A form', personaIds: [asker.id] }).id;
  arrange.post(app.rt, forms, { kind: 'user', text: 'Before the form.' });
  app.rt.toolsFor(arrange.agentIn(app.rt, forms).id).show_block({
    block: { id: 'when', type: 'form', version: 1, fallback: 'When?', fields: [{ id: 'day', label: 'Which day?', kind: 'text' }] },
  });
  arrange.post(app.rt, forms, { kind: 'user', text: 'After the form.' });
});
test.afterAll(async () => app?.stop());
failOnPageErrors(test);

/** Opens a conversation with the window on (the default) or off. @param {any} page @param {string} id */
async function open(page, id, on = true) {
  await page.addInitScript((flag) => (flag ? localStorage.removeItem('pb-window') : localStorage.setItem('pb-window', 'off')), on);
  await page.goto(`${app.origin}/#/t/${id}`);
  await synced(page, app, 15_000);
  await expect(page.locator('#main > .item:not([hidden])').last()).toBeVisible();
  await settled(page);
}

/** The ids of a conversation’s items, in order, as the server numbers them. @param {string} id */
const ids = (id) => app.store.items(id).map((/** @type {any} */ it) => it.id);
/** @param {any} page */
const focusedKey = (page) => page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement?.closest('#main > [data-key]'))?.dataset.key);
/** @param {any} page */
const firstKey = (page) => page.locator('#main > .item:not([hidden])').first().getAttribute('data-key');
/** @param {any} page */
const lastKey = (page) => page.locator('#main > .item:not([hidden])').last().getAttribute('data-key');
/** @param {any} page @param {string} key */
const item = (page, key) => page.locator(`#main > [data-key="${key}"]`);
/** Focuses an item without scrolling to it, as a reader’s own focus can, so the range doesn’t grow. @param {any} page @param {string} key */
const focusInPlace = (page, key) => item(page, key).evaluate((n) => /** @type {HTMLElement} */ (n).focus({ preventScroll: true }));

/** Each mounted article’s key, aria-posinset and aria-setsize. @param {any} page */
const places = (page) =>
  page
    .locator('#main > [role="article"]:not([hidden])')
    .evaluateAll((ns) => ns.map((n) => ({ key: n.getAttribute('data-key'), at: n.getAttribute('aria-posinset'), of: n.getAttribute('aria-setsize') })));

/**
 * Every mounted article says its place among all the conversation’s items, and how many there are.
 * @param {any} page @param {string} id @param {string} label
 */
async function expectPlaces(page, id, label) {
  const all = ids(id);
  const index = new Map(all.map((k, i) => [k, i]));
  const rows = await places(page);
  expect(rows.length, `${label}: articles are mounted`).toBeGreaterThan(0);
  expect(rows.length, `${label}: only some of the room is mounted`).toBeLessThan(all.length);
  for (const r of rows) {
    expect.soft(r.at, `${label}: ${r.key}’s place`).toBe(String((index.get(r.key ?? '') ?? -2) + 1));
    expect.soft(r.of, `${label}: ${r.key}’s set size`).toBe(String(all.length));
  }
}

/** Wheels up until the range grows above what it mounted. @param {any} page */
async function growUp(page) {
  const first = await firstKey(page);
  await page.mouse.move(400, 400);
  await expect(async () => {
    await page.mouse.wheel(0, -2500);
    expect(await firstKey(page)).not.toBe(first);
  }, 'the range grew up').toPass();
  await settled(page);
}

/** The page’s scroll position and the focused element’s key, to show nothing moved them. @param {any} page */
const still = (page) => page.evaluate(() => [Math.round(scrollY), document.activeElement?.closest('[data-key]')?.getAttribute('data-key') ?? null]);

test('#866 with the window on, each mounted item says its place among all the room’s items, through a growth, a jump and an add', async ({ page }) => {
  await open(page, room);
  await expect(page.locator('#main')).toHaveAttribute('data-window', 'on');
  await expectPlaces(page, room, 'opened');
  await growUp(page);
  await expectPlaces(page, room, 'grown up');
  // A jump far up loads the range around it, in place of the one loaded.
  const far = ids(room)[1200];
  await page.evaluate((key) => import('/app/js/needs-nav.mjs').then((m) => m.focusItem(key)), far);
  await expect(item(page, far)).toBeFocused();
  await settled(page);
  await expectPlaces(page, room, 'after a jump');
  // A new item, past the range while you read higher up: every mounted item counts it, and nothing moves.
  const before = await still(page);
  const size = ids(room).length;
  arrange.post(app.rt, room, { kind: 'user', text: 'One more, at the end.' });
  await synced(page, app);
  await expect
    .poll(async () => [...new Set((await places(page)).map((r) => r.of))], { message: 'every mounted item counts the new one' })
    .toEqual([String(size + 1)]);
  await expectPlaces(page, room, 'after an add');
  expect(await still(page), 'the view and focus stay where they were').toEqual(before);
});

test('#866 Alt+↑ and Alt+↓ across the range’s edges reach the next item, mounted or loaded first, and focused', async ({ page }) => {
  await open(page, room);
  const all = ids(room);
  // Past the mounted range, where the page holds the item but hasn’t mounted it.
  const top = /** @type {string} */ (await firstKey(page));
  const above = all[all.indexOf(top) - 1];
  await expect(item(page, above), 'the item above the range is off the page').toHaveCount(0);
  await focusInPlace(page, top);
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => focusedKey(page), { message: 'Alt+↑ reaches the item above the range' }).toBe(above);
  await expect(item(page, above)).toBeInViewport();
  await expect(item(page, above)).toHaveAttribute('aria-posinset', String(all.indexOf(above) + 1));
  // Past what the page has loaded: the first item it holds, with the one before it still on the server.
  const loaded = await page.evaluate((t) => import('/app/js/client.mjs').then((m) => m.itemsOf(t)[0].id), room);
  expect(all.indexOf(loaded), 'the page holds only the latest items').toBeGreaterThan(0);
  await page.evaluate((key) => import('/app/js/needs-nav.mjs').then((m) => m.focusItem(key)), loaded);
  await expect(item(page, loaded)).toBeFocused();
  await page.keyboard.press('Alt+ArrowUp');
  const unloaded = all[all.indexOf(loaded) - 1];
  await expect.poll(() => focusedKey(page), { message: 'Alt+↑ loads and reaches the item before what was loaded' }).toBe(unloaded);
  await expect(item(page, unloaded)).toBeInViewport();
  // A jump far up leaves the newest items off the page below the range.
  await page.evaluate((key) => import('/app/js/needs-nav.mjs').then((m) => m.focusItem(key)), all[1500]);
  await expect(item(page, all[1500])).toBeFocused();
  await settled(page);
  const bottom = /** @type {string} */ (await lastKey(page));
  const below = all[all.indexOf(bottom) + 1];
  await expect(item(page, below), 'the item below the range is off the page').toHaveCount(0);
  await focusInPlace(page, bottom);
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => focusedKey(page), { message: 'Alt+↓ reaches the item below the range' }).toBe(below);
  await expect(item(page, below)).toBeInViewport();
});

for (const on of [true, false]) {
  test(`#866 Alt+↓ steps over a replaced reply to the next item that draws, with the window ${on ? 'on' : 'off'}`, async ({ page }) => {
    await open(page, gaps, on);
    const list = app.store.items(gaps);
    // The last reply with an item after it, so all three are in the range the window opens on.
    const at = list.findLastIndex((/** @type {any} */ it, /** @type {number} */ i) => i < list.length - 1 && it.kind === 'agent');
    const [prev, gone, next] = [list[at - 1].id, list[at].id, list[at + 1].id];
    arrange.setItem(app.rt, gaps, gone, { status: 'replaced' });
    await synced(page, app);
    await expect(item(page, gone), 'the replaced reply draws nothing').toBeHidden();
    await item(page, prev).focus();
    await page.keyboard.press('Alt+ArrowDown');
    await expect.poll(() => focusedKey(page), { message: 'Alt+↓ steps over it' }).toBe(next);
    await page.keyboard.press('Alt+ArrowUp');
    await expect.poll(() => focusedKey(page), { message: 'Alt+↑ steps back over it' }).toBe(prev);
    if (on) {
      // Held by the window, a place is the item’s number in the whole room: the page doesn’t hold the rest of it to
      // know which others draw nothing. So the replaced reply keeps its number, and no other item’s place moves.
      const [p, n] = await Promise.all([prev, next].map((k) => item(page, k).getAttribute('aria-posinset')));
      expect(Number(n), 'the items around the replaced reply keep their places').toBe(Number(p) + 2);
      await expectPlaces(page, gaps, 'after the reply was replaced');
    }
  });
}

for (const [on, id] of /** @type {const} */ ([
  [true, () => room],
  [false, () => small],
])) {
  test(`#866 Home and End on an item go to the first and last items, with the window ${on ? 'on' : 'off'}`, async ({ page }) => {
    await open(page, id(), on);
    const all = ids(id());
    await item(page, all.at(-1)).focus();
    await page.keyboard.press('Home');
    await expect.poll(() => focusedKey(page), { message: 'Home goes to the first item' }).toBe(all[0]);
    await expect(item(page, all[0])).toBeInViewport();
    await expect(item(page, all[0])).toHaveAttribute('aria-posinset', '1');
    await page.keyboard.press('End');
    await expect.poll(() => focusedKey(page), { message: 'End goes to the last item' }).toBe(all.at(-1));
    await expect(item(page, all.at(-1))).toBeInViewport();
    await expect(item(page, all.at(-1))).toHaveAttribute('aria-posinset', String(all.length));
  });
}

test('#866 Home and End with focus on the page, not an item, still go to the top and the end, and leave focus where it is', async ({ page }) => {
  await open(page, room);
  const all = ids(room);
  await page.locator('#main').click({ position: { x: 5, y: 5 } });
  const was = await page.evaluate(() => document.activeElement?.tagName);
  await page.keyboard.press('Home');
  await expect(item(page, all[0])).toBeInViewport();
  expect(await page.evaluate(() => document.activeElement?.tagName), 'focus stays where it was').toBe(was);
  await page.keyboard.press('End');
  await expect(item(page, all.at(-1))).toBeInViewport();
});

test('#866 Home and End in a field inside an item move its caret, and focus stays in the field', async ({ page }) => {
  await open(page, forms);
  const field = page.getByRole('textbox', { name: 'Which day?' });
  await field.click();
  await page.keyboard.type('Friday');
  await page.keyboard.press('Home');
  await page.keyboard.type('X');
  await page.keyboard.press('End');
  await page.keyboard.type('Y');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('XFridayY');
});

for (const [on, id] of /** @type {const} */ ([
  [true, () => room],
  [false, () => small],
])) {
  test(`#866 each item that draws is an article with its place, in a transcript that isn’t a feed, with the window ${on ? 'on' : 'off'}`, async ({ page }) => {
    await open(page, id(), on);
    await expect(page.locator('#main'), 'not a feed, which may hold only articles').not.toHaveAttribute('role', 'feed');
    const items = await page
      .locator('#main > .item')
      .evaluateAll((ns) =>
        ns
          .filter((n) => !(/** @type {HTMLElement} */ (n).hidden) && (n.getAttribute('role') !== 'article' || !n.hasAttribute('aria-posinset')))
          .map((n) => n.outerHTML.slice(0, 120)),
      );
    expect(items, 'every item that draws is an article with its place').toEqual([]);
  });
}

/** What axe finds in the transcript against WCAG 2.1 A and AA, rule by rule, with a few of the nodes. @param {any} page */
async function axe(page) {
  // Evaluated as the DevTools protocol does, which the page’s policy on scripts doesn’t cover (demo-a11y.spec.mjs).
  await page.evaluate(`${AXE};0`);
  return page.evaluate(() =>
    /** @type {any} */ (window).axe
      .run({ include: ['#main'] }, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] })
      .then((/** @type {any} */ r) =>
        r.violations.map((/** @type {any} */ v) => ({ rule: v.id, nodes: v.nodes.slice(0, 3).map((/** @type {any} */ n) => n.target.join(' ')) })),
      ),
  );
}

for (const on of [true, false])
  for (const width of [375, 1280])
    test(`#866 axe finds nothing in the transcript at ${width} px, with the window ${on ? 'on' : 'off'}`, async ({ page }) => {
      test.setTimeout(60_000);
      await page.setViewportSize({ width, height: 812 });
      await open(page, gaps, on);
      expect(await axe(page)).toEqual([]);
    });
