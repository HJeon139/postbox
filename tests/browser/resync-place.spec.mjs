// A resync (Postbox started again, or a Retry) leaves the person where they were reading, however far from the end: it
// loaded a conversation’s latest messages when the page had them all, and took a reader of the first ones away from them.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, startPostbox, synced } from './postbox.mjs';
import { away, room } from './resync-fixture.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('resync-place');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

/** The message across the middle of the window, and where it is. @param {import('@playwright/test').Page} page */
const read = (page) =>
  page.evaluate(() => {
    const el = [...document.querySelectorAll('#main > [data-key]')].find((x) => x.getBoundingClientRect().bottom > innerHeight / 2);
    return { text: el?.textContent?.match(/Message \d+/)?.[0], top: el?.getBoundingClientRect().top ?? Number.NaN };
  });

test('a resync keeps the place of someone reading the first of 400 messages', async ({ page }) => {
  await room(app, page, 'Far up', 400, 0);
  await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
  await page.locator('#main').hover();
  await page.keyboard.press('Home');
  await expect(page.locator('#main')).toContainText('Message 0');
  await page.mouse.wheel(0, 1500);
  await settled(page);
  const was = await read(page);
  const back = await away(app, page);
  await back();
  await synced(page, app);
  const now = await read(page);
  expect(now.text).toBe(was.text);
  expect(Math.abs(now.top - was.top)).toBeLessThanOrEqual(2);
});
