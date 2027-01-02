// The foot of the sidebar, with the version in it, stays in view however long the list of conversations is (#2964).

import { expect, test } from '@playwright/test';
import { failOnPageErrors, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
/** @type {{ id: string }[]} */
const threads = [];
test.beforeAll(async () => {
  app = await startPostbox('rail-foot', { demo: false });
  app.store.emit('project', { id: 'pr_foot', name: 'Foot', folder: app.root });
  const persona = app.rt.createPersona({ handle: 'ada', backend: 'mock' });
  for (let i = 0; i < 30; i++) threads.push(app.rt.createThread({ projectId: 'pr_foot', title: `Conversation ${i}`, personaIds: [persona.id] }));
});
test.afterAll(() => app?.stop());
failOnPageErrors(test);

const open = async (page) => {
  await page.goto(`${app.origin}/#/t/${threads[0].id}`);
  await synced(page, app);
};

test('the version shows at the bottom of the window wherever a long list is scrolled to', async ({ page }) => {
  await open(page);
  const rail = page.locator('nav.rail');
  const version = page.locator('.rail-build');
  await expect(version).toBeInViewport({ ratio: 1 });
  const before = await version.boundingBox();
  const scrolled = await rail.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(scrolled, 'the list is longer than the window').toBeGreaterThan(200);
  await expect(version).toBeInViewport({ ratio: 1 });
  expect(await version.boundingBox(), 'it doesn’t move as the list scrolls').toEqual(before);
  const last = await rail.locator('a.row').last().boundingBox();
  const foot = await page.locator('.rail-foot').boundingBox();
  expect((last?.y ?? 0) + (last?.height ?? 0), 'the last row can be scrolled clear of it').toBeLessThanOrEqual(foot?.y ?? 0);
});

test('a conversation reached with Tab is never behind it', async ({ page }) => {
  await open(page);
  const rows = page.locator('nav.rail a.row');
  await rows.first().focus();
  for (let i = 1; i < (await rows.count()); i++) {
    await page.keyboard.press('Tab');
    const hidden = await page.evaluate(() => {
      const at = document.activeElement;
      if (!at?.matches('nav.rail a.row')) return 0;
      return at.getBoundingClientRect().bottom - (document.querySelector('.rail-foot')?.getBoundingClientRect().top ?? 0);
    });
    expect(hidden).toBeLessThanOrEqual(0);
  }
});

test('the notice of what isn’t installed scrolls with the list, and covers none of it', async ({ page }) => {
  await page.route('**/api/state', async (route) => {
    const answer = await route.fetch();
    const body = await answer.json();
    body.config = { ...body.config, realBackends: true, versions: { ...body.config.versions, claudeCode: null }, adapters: ['mock'] };
    await route.fulfill({ response: answer, json: body });
  });
  await open(page);
  await expect(page.locator('.rail > .install-note')).toHaveCount(1);
  expect((await page.locator('.rail-foot').boundingBox())?.height).toBeLessThan(88);
});

test('closing what its buttons open leaves the list where it was', async ({ page }) => {
  await open(page);
  const rail = page.locator('nav.rail');
  await rail.evaluate((el) => (el.scrollTop = 120));
  // By the mouse alone: a locator’s click may scroll to what it clicks first.
  const at = await page.locator('.rail-foot button').first().boundingBox();
  await page.mouse.click((at?.x ?? 0) + 40, (at?.y ?? 0) + 10);
  await expect(page.locator('.backdrop, .sheet').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.rail-foot button').first()).toBeFocused();
  expect(await rail.evaluate((el) => el.scrollTop)).toBe(120);
});
