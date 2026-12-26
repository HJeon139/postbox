// #2727: a picture whose height isn’t known before it arrives, and a diagram’s frame, take their height as they load,
// and move what’s below them. A press on a control below that’s down as one loads still clicks: the room it takes
// waits for the press to end (after-press.mjs), on a page too short to scroll and on one that scrolls. With no press,
// it takes its room as soon as it loads. The test holds the picture’s answer, or the diagram’s library, until it says.

import { expect, test } from '@playwright/test';
import { KINDS, openHeld } from './load-press-fixture.mjs';
import { failOnPageErrors, frames, PHONE, startPostbox, synced } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('load-press');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

for (const { width, height, phone } of [
  { width: 1280, height: 900, phone: false },
  { width: 375, height: 812, phone: true },
])
  test.describe(`${width} px`, () => {
    test.use(phone ? { viewport: { width, height }, ...PHONE } : { viewport: { width, height } });

    for (const kind of KINDS) {
      for (const long of [false, true])
        test(`${width} px, ${long ? 'a room that scrolls' : 'a room too short to scroll'}: a press below ${kind.name} that’s down as it loads still clicks`, async ({
          page,
        }) => {
          const { monday, release } = await openHeld(app, page, kind, long);
          await monday.scrollIntoViewIfNeeded();
          const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
          await page.mouse.down();
          await release();
          // A room that scrolls holds what’s pressed within a pixel (view-hold.mjs); one too short to scroll can’t.
          const after = /** @type {{ x: number, y: number }} */ (await monday.boundingBox());
          expect(Math.abs(after.y - box.y), 'the button stayed under the pointer').toBeLessThan(1);
          await page.mouse.up();
          await expect(monday, 'the click landed').toHaveAttribute('aria-pressed', 'true');
          await expect.poll(() => kind.shown(page), { message: `${kind.name} takes its height once the press ends` }).toBe(true);
        });

      test(`${width} px: with no press, ${kind.name} takes its height as soon as it loads`, async ({ page }) => {
        const { release } = await openHeld(app, page, kind, false);
        await release();
        expect(await kind.shown(page), 'its height, in the frame it loaded').toBe(true);
      });
    }
  });

// An SVG is shown and timed only at the size it takes (md-slow-time.mjs): one that loads under a press and comes into
// view before the press ends waits for the end too, or it would be timed at the size the press holds it at.
test('a picture that loads under a press and comes into view before it ends is shown once the press ends', async ({ page }) => {
  const { monday, release } = await openHeld(app, page, KINDS[0], false, 10);
  const picture = page.locator('img.md-img');
  await expect(picture, 'out of view as the room opens').not.toBeInViewport();
  await monday.scrollIntoViewIfNeeded();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await release();
  await picture.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  await expect(picture, 'in view while the press is down').toBeInViewport();
  await frames(page);
  expect(await picture.evaluate((n) => n.hasAttribute('data-held')), 'still held while the press is down').toBe(true);
  await page.mouse.up();
  await expect(picture, 'shown once the press ends').not.toHaveAttribute('data-held');
  await expect.poll(() => KINDS[0].shown(page), { message: 'at the size it takes' }).toBe(true);
});

// Only a picture whose size the press holds waits for its end (md-slow-time.mjs): one that loaded before the press has
// its size, and is shown as it comes into view, as with no press.
test('a picture loaded before a press that comes into view under it is shown at once', async ({ page }) => {
  const { monday, release } = await openHeld(app, page, KINDS[0], false, 10);
  const picture = page.locator('img.md-img');
  await release();
  await expect(picture, 'out of view, so not shown yet').toHaveAttribute('data-held');
  await monday.scrollIntoViewIfNeeded();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await picture.evaluate((n) => n.scrollIntoView({ block: 'center' }));
  // Well inside HOLD_MS (dom.mjs), the longest a press holds anything.
  await expect(picture, 'shown while the press is down').not.toHaveAttribute('data-held', { timeout: 1000 });
  await page.mouse.up();
});

// A press that outlasts TOO_LONG_MS (md-slow-notes.mjs) over an SVG that loads under it isn’t the picture’s drawing:
// the next page to draw it doesn’t say it takes too long.
test('an SVG that loads under a press of over 2 seconds isn’t noted as too slow', async ({ page }) => {
  const { monday, release } = await openHeld(app, page, KINDS[0], false);
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const downAt = Date.now();
  await release();
  await expect.poll(() => Date.now() - downAt, { message: 'the press outlasts TOO_LONG_MS' }).toBeGreaterThan(2200);
  await page.mouse.up();
  await expect.poll(() => KINDS[0].shown(page), { message: 'shown once the press ends' }).toBe(true);
  await frames(page);
  await page.reload();
  await synced(page, app);
  await expect(page.locator('img.md-img'), 'drawn again, with no notice in its place').toBeVisible();
  await expect(page.getByText('takes too long to draw'), 'not said to take too long').toHaveCount(0);
});
