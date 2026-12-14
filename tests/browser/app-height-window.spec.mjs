// An app whose height follows its own window, with its root box left out of it, keeps the height it first gave. Postbox
// sizes the app’s frame to what it reports, so measuring again on the frame’s resize made such an app a little taller
// each time, without end (#2298’s review: 12 million px in two seconds).

import { expect, test } from '@playwright/test';
import { settled } from './postbox.mjs';
import { frameSize, regionRoom } from './review-app-region-fixture.mjs';

const room = regionRoom('app-height-window');
const OVERLAY = '<div style="position:absolute;top:0;left:0;width:100%;height:110vh;background:var(--s1)"></div><p>Covers its window</p>';

test('an app taller than its own window, drawn over it, is sized once and doesn’t grow', async ({ page }) => {
  const { block } = await room.review(page, {}, OVERLAY);
  await expect(block.locator('iframe.app-iframe')).toHaveAttribute('data-sized', '1');
  await settled(page);
  // 110% of the 200 px its frame starts at, which WebKit measures twice as it loads (242).
  const { height } = await frameSize(block);
  expect(height).toBeLessThan(250);
  // Not between two steps of it, either: the same after the frame has drawn a while.
  await page
    .frameLocator('iframe.app-iframe')
    .last()
    .locator('body')
    .evaluate(
      () =>
        new Promise((done) => {
          let n = 0;
          const next = () => (++n > 30 ? done(undefined) : requestAnimationFrame(next));
          next();
        }),
    );
  expect((await frameSize(block)).height).toBe(height);
});
