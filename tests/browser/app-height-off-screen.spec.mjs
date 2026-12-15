// An app gets its own height though it’s off screen. A frame can load before the page has laid it out, when it measures
// nothing, and the browser runs no ResizeObserver in a frame off screen. After a reload the app then kept its 200 px
// placeholder until the person scrolled near it, and grew as they read (CI, review-moved-app.spec.mjs).

import { expect, test } from '@playwright/test';
import { synced } from './postbox.mjs';
import { frameSize, regionRoom } from './review-app-region-fixture.mjs';

const room = regionRoom('app-height-off-screen');

// A long one is measured at the cap first (app/js/app-height.mjs), which can’t wait for a frame to be drawn either.
for (const { what, code, height } of [
  { what: 'an app', code: undefined, height: 320 },
  { what: 'a long app', code: '<div style="height:1500px">Long</div>', height: 1500 },
])
  test(`${what} that loads before it’s laid out, then stands off screen, gets its height there`, async ({ page }) => {
    const { block } = await room.review(page, {}, code);
    await expect.poll(() => frameSize(block).then((s) => s.height)).toBe(height);
    // Something long under it, so the room opens at its end with the app above the window.
    const thread = /** @type {RegExpMatchArray} */ (page.url().match(/#\/t\/([^/?]+)/))[1];
    room.app.rt.sendMessage(thread, { text: Array.from({ length: 60 }, (_v, i) => `Line ${i + 1}.`).join('\n\n') });
    // After the reload, the page is busy for a while as each app goes in, as with a long room on a slow computer: the app
    // loads in a process of its own meanwhile, with no layout yet. Whether the browser then draws a frame off screen once,
    // ResizeObserver and all, or never, is a race of its own (18 of 384 reloads never), so here it never does.
    await page.addInitScript(() => {
      if (window !== top) {
        window.ResizeObserver = class {
          observe() {}
          unobserve() {}
          disconnect() {}
        };
        return;
      }
      const held = new WeakSet();
      new MutationObserver(() => {
        for (const f of document.querySelectorAll('iframe.app-iframe')) {
          if (held.has(f)) continue;
          held.add(f);
          const until = performance.now() + 1500;
          while (performance.now() < until);
        }
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await synced(page, room.app);
    const frame = block.locator('iframe.app-iframe');
    await expect(frame).toHaveCount(1);
    await expect.poll(() => frame.evaluate((f) => f.style.height)).toBe(`${height}px`);
    expect(await frame.evaluate((f) => f.getBoundingClientRect().bottom), 'off screen all along').toBeLessThan(0);
  });
