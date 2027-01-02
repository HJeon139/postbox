// The page loads itself again when Postbox’s build changes under it, and the reader is where they were
// (designs/architecture/page-version.md, whose row each test names). What holds it: page-version-holds.spec.mjs.

import { expect, test } from '@playwright/test';
import { app, isOld, loads, mark, open, serve, starts, stays, still } from './page-version.mjs';
import { allowPageError, settled, synced } from './postbox.mjs';

serve(test, 'page-version');

test('1, 2, 19 it loads again for another build, not the same one, and again for the one before', async ({ page }) => {
  const r = await open(page);
  await mark(page);
  const first = starts(/** @type {any} */ (app.rt.config).build);
  await synced(page, app);
  await stays(page, 'the same build');
  starts();
  await loads(page);
  await expect(page).toHaveURL(new RegExp(`#/t/${r.t.id}$`));
  await expect(page.locator('#toasts')).toBeEmpty();
  await mark(page);
  starts(first);
  await loads(page, 'back to the build before');
  await mark(page);
  starts({ version: first.version, commit: 'abc1234' });
  await loads(page, 'the same version, from another commit');
});

test('12 it waits while the person moves, and not once they’re still', async ({ page }) => {
  await open(page);
  await mark(page);
  await page.mouse.move(299, 300);
  starts();
  for (let i = 0; i < 4; i++) {
    await page.clock.fastForward(20_000);
    await page.mouse.move(300 + i, 300);
  }
  expect(await isOld(page)).toBe(true);
  await loads(page);
});

test('3 a page whose HTML is another build’s than its first state loads itself at once, and only once if it gets that HTML again', async ({ page }) => {
  // As a cached copy, the page itself is always the old one; asked for, the server answers as the new build.
  await page.route(/\/$/, async (route) => {
    if (route.request().resourceType() !== 'document') return route.continue();
    const r = await route.fetch({ headers: await route.request().allHeaders() });
    await route.fulfill({ response: r, body: (await r.text()).replace(/data-build="[^"]*"/, 'data-build="0.0.1"') });
  });
  let pages = 0;
  page.on('domcontentloaded', () => pages++);
  // Whether the page had drawn the conversation when it went.
  await page.addInitScript(() =>
    addEventListener('pagehide', () => sessionStorage.setItem('drew', String(document.querySelector('#main[data-thread]') !== null))),
  );
  // A whole page load, which takes CI more than an expect’s own 5 s when it’s busy.
  await open(page, { loaded: () => expect.poll(() => pages, { message: 'it loads itself', timeout: 15_000 }).toBe(2) });
  expect(await page.evaluate(() => sessionStorage.getItem('drew')), 'before it drew').toBe('false');
  for (let i = 0; i < 4; i++) await still(page);
  await synced(page, app);
  expect(pages, 'and not again').toBe(2);
});

test('4 a composer’s words don’t hold it: they’re there after, with the focus and the caret', async ({ page }) => {
  const other = await open(page);
  await page.locator('#composer-input').fill('For later.');
  const r = await open(page);
  await page.locator('#composer-input').click();
  await page.keyboard.type('Half a thought');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  await mark(page);
  starts();
  await loads(page);
  await expect(page.locator('#composer-input')).toBeFocused();
  await page.keyboard.type('!');
  await expect(page.locator('#composer-input')).toHaveValue('Half a thou!ght');
  await page.goto(`${app.origin}/#/t/${other.t.id}`);
  await expect(page.locator('#composer-input')).toHaveValue('For later.');
  expect(r.t.id).not.toBe(other.t.id);
});

/** A message across the middle of a box, and where it is. @param {import('@playwright/test').Page} page @param {string} box */
const read = (page, box) =>
  page.evaluate((sel) => {
    const el = /** @type {HTMLElement} */ (document.querySelector(sel));
    const found = [...el.querySelectorAll(':scope [data-key]')].find((x) => x.getBoundingClientRect().bottom > innerHeight / 2);
    return { text: found?.textContent?.match(/Reply \d+\./)?.[0], top: found?.getBoundingClientRect().top ?? Number.NaN };
  }, box);

test('13, 14, 16 the place comes back, far from the end and in the thread beside it, over the address’s message', async ({ page }) => {
  const r = await open(page, { replies: 400 });
  const items = app.store.items(r.t.id);
  const topic = app.rt.startTopic(r.t.id, items[0].id).threadId;
  r.say(60, topic);
  await page.goto(`${app.origin}/#/t/${r.t.id}/side/${topic}?m=${app.store.items(topic)[50].id}`);
  await synced(page, app);
  await page.locator('.sp-body').hover();
  for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -700);
  // Past what a load brings by itself: the first messages of 400.
  await page.locator('#main').hover();
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.keyboard.press('Home');
  await expect(page.locator('#main')).toContainText('Reply 0.');
  await page.mouse.wheel(0, 1500);
  await settled(page);
  const was = [await read(page, '#main'), await read(page, '.sp-body')];
  expect(was[0].text).toBeTruthy();
  await mark(page);
  starts();
  await loads(page);
  await settled(page);
  for (const [i, box] of ['#main', '.sp-body'].entries()) {
    const now = await read(page, box);
    expect(now.text, box).toBe(was[i].text);
    expect(Math.abs(now.top - was[i].top), box).toBeLessThanOrEqual(2);
  }
  r.say(1);
  await synced(page, app);
  expect((await read(page, '#main')).text, 'and it’s held there').toBe(was[0].text);
});

test('13, 15 following the end it follows it after, and with its message gone it opens at the end', async ({ page }) => {
  const r = await open(page, { replies: 60 });
  await mark(page);
  starts();
  await loads(page);
  await expect(page.locator('#main')).toHaveAttribute('data-view-mode', 'following');
  await page.evaluate(
    (id) =>
      sessionStorage.setItem('pb-place', JSON.stringify({ places: [[`false:${id}`, { anchor: { key: 'it_gone', at: 100 }, unseen: 0 }], 7, ['x']], focus: 3 })),
    r.t.id,
  );
  allowPageError(page, /404/); // it asks for that message first
  await page.reload();
  await synced(page, app);
  await expect(page.locator('#main')).toContainText('Reply 59.');
});

test('17, 18 it stays while the server doesn’t answer as the new build, and loads once for each of two that answer in turn', async ({ page }) => {
  await open(page);
  await mark(page);
  let pages = 0;
  page.on('framenavigated', () => pages++);
  await page.route(/\/$/, (route) => (route.request().resourceType() === 'document' ? route.continue() : route.fulfill({ status: 200, body: 'Sign in' })));
  let asked = 0;
  page.on('request', (q) => q.resourceType() !== 'document' && new URL(q.url()).pathname === '/' && asked++);
  const two = starts();
  await synced(page, app);
  await stays(page, 'a sign-in answers');
  // Asked a few times at first, and then at most once a minute.
  for (let i = 0; i < 20; i++) await page.clock.runFor(1_000);
  const early = asked;
  for (let i = 0; i < 60; i++) await page.clock.runFor(1_000);
  expect(early).toBeGreaterThan(3);
  expect(asked - early).toBeLessThanOrEqual(1);
  await page.unroute(/\/$/);
  await loads(page);
  const second = app.store.epoch;
  // Marked again, so the wait is for this load: asked anything sooner, the page can go while it answers (#2673).
  await mark(page);
  const one = starts();
  await loads(page, 'for the second build');
  const first = app.store.epoch;
  // Each is known now, and neither loads the page again however often they change places.
  const was = pages;
  for (const [build, epoch] of [
    [two, second],
    [one, first],
    [two, second],
  ]) {
    /** @type {any} */ (app.rt.config).build = build;
    app.store.epoch = /** @type {string} */ (epoch);
    for (const told of app.store.reloaders) told();
    await synced(page, app);
    for (let i = 0; i < 3; i++) await still(page);
  }
  expect(pages - was).toBeLessThanOrEqual(1);
});

test('20 a browser that keeps nothing for the page never has it load itself', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() {
        throw new DOMException('refused', 'SecurityError');
      },
    });
  });
  await open(page);
  await mark(page);
  starts();
  await synced(page, app);
  await stays(page);
});
