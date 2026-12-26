// #2727: a press that’s down as a picture or a diagram loads holds the room it takes until the press ends
// (after-press.mjs). A touch’s press ends at its tap’s click, or soon after it lifts when it gets none (pressEnds, dom.mjs).

import { expect, test } from '@playwright/test';
import { KINDS, openHeld } from './load-press-fixture.mjs';
import { failOnPageErrors, PHONE, startPostbox } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('load-press-tap');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

// A touch’s click comes after its pointerup, with the mouse events the browser makes for a tap (pressEnds, dom.mjs).
test.describe('a tap', () => {
  test.use({ viewport: { width: 375, height: 812 }, ...PHONE });
  for (const kind of KINDS)
    test(`375 px: a tap below ${kind.name} whose finger is down as it loads still clicks`, async ({ page }) => {
      const { monday, release } = await openHeld(app, page, kind, false);
      await monday.scrollIntoViewIfNeeded();
      const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
      const touch = await page.context().newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
      await release();
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect(monday, 'the tap landed').toHaveAttribute('aria-pressed', 'true');
      await expect.poll(() => kind.shown(page), { message: `${kind.name} takes its height once the tap ends` }).toBe(true);
    });

  // A touch whose touchend is cancelled gets no click: it lets go TAP_MS after it lifts (dom.mjs), not at HOLD_MS.
  test('375 px: a touch with no click lets a picture take its height soon after it lifts', async ({ page }) => {
    await page.addInitScript(() => addEventListener('touchend', (e) => e.preventDefault(), { passive: false }));
    const { monday, release } = await openHeld(app, page, KINDS[0], false);
    const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }] });
    await release();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => KINDS[0].shown(page), { message: 'its height, well before HOLD_MS', timeout: 1000 }).toBe(true);
    await expect(monday, 'not a click').not.toHaveAttribute('aria-pressed', 'true');
  });

  // A second touch within TAP_MS of one with no click is a press of its own: the first one’s timer doesn’t end it.
  test('375 px: a second touch soon after one with no click holds a picture while it’s down', async ({ page }) => {
    await page.addInitScript(() => addEventListener('touchend', (e) => e.preventDefault(), { passive: false }));
    const { monday, release } = await openHeld(app, page, KINDS[0], false);
    const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
    const at = [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    await release();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at });
    const downAt = Date.now();
    await expect.poll(() => Date.now() - downAt, { message: 'the second finger stays down past TAP_MS' }).toBeGreaterThan(700);
    expect(await KINDS[0].shown(page), 'still held while the second finger is down').toBe(false);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => KINDS[0].shown(page), { message: 'its height once the second touch lifts', timeout: 1000 }).toBe(true);
  });
});
