// An app in a review that’s always taller than its window settles, where each height Postbox gave it made it taller
// without end (app/js/app-height.mjs). One that really is long, or gets longer, is still drawn whole.

import { expect, test } from '@playwright/test';
import { drag, frameSize, regionRoom } from './review-app-region-fixture.mjs';

const room = regionRoom('app-height-follows');
const FOLLOWS = '<main style="min-height:100vh;padding:12px;box-sizing:content-box">Covers its window, and a margin</main>';
/** The cap apps.mjs gives an app in the transcript. @param {import('@playwright/test').Page} page */
const capOf = (page) => page.evaluate(() => Math.round(Math.min(innerHeight * 0.8, 760)));
/** The app’s height, once it has been the same for a second: longer than either wait in app-height.mjs. */
async function settledHeight(block) {
  let last = { height: -1, at: 0 };
  await expect
    .poll(
      async () => {
        const { height } = await frameSize(block);
        if (height !== last.height) last = { height, at: Date.now() };
        return Date.now() - last.at;
      },
      { timeout: 15_000, message: 'the app’s height to hold still for a second' },
    )
    .toBeGreaterThan(1000);
  return last.height;
}

test('an app that follows its window settles at the height it has in the transcript, through a resize, a mark and a reload', async ({ page }) => {
  const { block } = await room.review(page, {}, FOLLOWS);
  expect(await settledHeight(block)).toBe(await capOf(page));
  await test.step('a narrower, shorter window', async () => {
    await page.setViewportSize({ width: 800, height: 640 });
    await expect.poll(async () => (await settledHeight(block)) - (await capOf(page))).toBe(0);
  });
  await test.step('a mark on it doesn’t move it', async () => {
    await block.getByRole('button', { name: 'Mark a part of the app' }).click();
    await drag(page, block, [0.2, 0.2], [0.5, 0.4]);
    await expect(block.getByRole('textbox', { name: /^Comment on region/ })).toBeFocused();
    expect(await settledHeight(block)).toBe(await capOf(page));
    await page.keyboard.press('Escape');
  });
  await test.step('the app’s own copy in the conversation, full screen and back, which measures every copy again', async () => {
    await page.getByRole('button', { name: 'Full screen', exact: true }).click();
    await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
    expect(await settledHeight(block)).toBe(await capOf(page));
  });
  await test.step('a reload', async () => {
    await page.reload();
    await expect(block.locator('iframe.app-iframe')).toHaveAttribute('data-sized', '1');
    expect(await settledHeight(block)).toBe(await capOf(page));
  });
});

test('a long app is drawn whole, and stays whole as rows come in and a section opens', async ({ page }) => {
  const LONG = `<main style="padding:12px"><div style="height:1200px">Long</div><div id="rows"></div>
<details><summary>More</summary><div style="height:500px">Opened</div></details></main>
<script>
let n = 0;
const add = setInterval(() => {
  const row = document.createElement('p');
  row.style.cssText = 'height:40px;margin:0';
  document.getElementById('rows').append(row);
  if (++n === 30) clearInterval(add);
}, 60);
</script>`;
  const { block } = await room.review(page, {}, LONG);
  const app = block.frameLocator('iframe.app-iframe');
  const whole = () => app.locator('html').evaluate((html) => html.scrollHeight - innerHeight);
  await expect.poll(() => app.locator('#rows p').count()).toBe(30);
  expect(await settledHeight(block)).toBeGreaterThan(2400);
  expect(await whole()).toBe(0);
  await app.locator('details').evaluate((d) => {
    /** @type {HTMLDetailsElement} */ (d).open = true;
  });
  await expect.poll(whole).toBe(0);
  expect(await settledHeight(block)).toBeGreaterThan(2900);
});
