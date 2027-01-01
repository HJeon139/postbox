// A long app put at the cap while a press holds its frame’s height, when a resize during the press makes the cap that
// held height (#2728): the frame doesn’t change, so neither does the app’s window. It still gets its full height, and
// Postbox doesn’t ask it for its height again and again, waiting for a window that won’t change (app/js/app-height.mjs).

import { expect, test } from '@playwright/test';
import { frameSize, regionRoom } from './review-app-region-fixture.mjs';

const room = regionRoom('app-height-press-resize');
const HELD = 480;
const LONG = 5000;
const CODE = `<style>body { margin: 0 }</style><main id="m" style="height:${HELD}px">Short, then long</main>
<script>
let asks = 0;
addEventListener('message', (e) => { if (e.data?.type === 'measure') asks++; });
window.asks = () => asks;
window.grow = () => { document.getElementById('m').style.height = '${LONG}px'; };
</script>`;

test('a long app put at the cap under a press, and a resize that makes the cap its held height, gets its full height and isn’t asked again', async ({
  page,
}) => {
  const { block } = await room.review(page, {}, CODE);
  const app = block.frameLocator('iframe.app-iframe').locator('html');
  await expect.poll(async () => (await frameSize(block)).height, { message: 'the app’s own height, under the cap' }).toBe(HELD);
  // The size messages Postbox has handled: a listener added now hears each after apps.mjs has.
  await page.evaluate(() => {
    const sizes = /** @type {number[]} */ ([]);
    Object.assign(window, { sizes });
    addEventListener('message', (e) => e.data?.type === 'size' && sizes.push(e.data.height));
  });
  await page.locator('#composer-input').hover();
  await page.mouse.down();
  await app.evaluate(() => /** @type {any} */ (window).grow());
  // Reported in its window under the cap: Postbox puts it at the cap, which waits for the press to end.
  await expect.poll(() => page.evaluate((h) => /** @type {any} */ (window).sizes.includes(h), LONG)).toBe(true);
  expect((await frameSize(block)).height, 'held by the press').toBe(HELD);
  // A window whose cap (80% of it) is the held height sizes the frame at once, to the height it has.
  await page.setViewportSize({ width: 1280, height: HELD / 0.8 });
  expect(await page.evaluate(() => Math.min(innerHeight * 0.8, 760))).toBe(HELD);
  await page.mouse.up();
  await expect.poll(async () => (await frameSize(block)).height, { message: 'its full height', timeout: 10_000 }).toBe(LONG);
  // Not asked again: the count holds for a second and a half, longer than ASK_MS (app-height.mjs) several times over.
  let last = { asks: -1, at: 0 };
  await expect
    .poll(
      async () => {
        const asks = await app.evaluate(() => /** @type {any} */ (window).asks());
        if (asks !== last.asks) last = { asks, at: Date.now() };
        return Date.now() - last.at;
      },
      { timeout: 10_000, message: 'no more asks for its height' },
    )
    .toBeGreaterThan(1500);
  expect((await frameSize(block)).height).toBe(LONG);
});
