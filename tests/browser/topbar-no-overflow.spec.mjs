// The top bar never makes a phone’s page wider than its window (#866, #837, #940), at 375 px with a side thread and
// Work open. A phone widens its viewport to fit an overflow, so a bar too wide for even one frame would lay the page
// out wider and the open thread would stop following its end. The bar’s ResizeObserver (shell.mjs, fitTopbar) refits
// it before paint, so the page is read each time nodes are added or removed, and on each of its first 240 frames.

import { expect, test } from '@playwright/test';
import { widestRight } from './page-width.mjs';
import { failOnPageErrors, PHONE, settled } from './postbox.mjs';
import { citationFixes } from './work-pane.mjs';

/** @type {Awaited<ReturnType<typeof citationFixes>>} */
let ctx;
let topic;
test.beforeAll(async () => {
  test.setTimeout(150_000);
  ctx = await citationFixes('topbar-no-overflow');
  ({ topic } = ctx);
});
test.afterAll(async () => ctx?.stop());
failOnPageErrors(test);
test.use({ viewport: { width: 375, height: 812 }, ...PHONE });

test('#866 at 375 px on a phone, opening a side thread beside Work never lays the page out wider than the window', async ({ page }) => {
  // The page’s laid-out width, as page-width.mjs measures it: its scrollWidth reads the window’s through its clip.
  await page.addInitScript({ content: `window.__pageWidth = ${widestRight.toString()};` });
  await page.addInitScript(() => {
    const pageWidth = /** @type {any} */ (window).__pageWidth;
    // Before <body> exists, nothing is laid out past the window.
    const laidOut = () => (document.body ? pageWidth() : 0);
    const widest = /** @type {any} */ ((window.__widest = { page: 0, bar: 0, frames: 0 }));
    const tick = () => {
      const bar = document.querySelector('header.topbar');
      widest.page = Math.max(widest.page, laidOut());
      if (bar) widest.bar = Math.max(widest.bar, bar.scrollWidth - bar.clientWidth);
      if (++widest.frames < 240) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    const start = () =>
      new MutationObserver(() => {
        widest.page = Math.max(widest.page, laidOut());
      }).observe(document.body, { childList: true, subtree: true });
    if (document.body) start();
    else document.addEventListener('DOMContentLoaded', start);
  });
  await ctx.open(page, `/side/${topic}?work`);
  await settled(page);
  const widest = await page.evaluate(() => /** @type {any} */ (window).__widest);
  expect(widest.frames, 'frames sampled').toBeGreaterThan(5);
  expect(widest.page, 'the page’s widest frame').toBeLessThanOrEqual(375);
});
