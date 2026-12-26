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

/**
 * A press that can come within TAP_MS of a touch with no click, how it goes down and up, and whether it clicks Monday.
 * @typedef {import('@playwright/test').Page} Page @typedef {import('@playwright/test').CDPSession} Touch
 * @type {{ name: string, down: (page: Page, touch: Touch, at: { x: number, y: number }) => Promise<void>,
 *   up: (page: Page, touch: Touch) => Promise<void> }[]}
 */
const SECOND = [
  {
    name: 'a second touch',
    down: (_page, touch, at) => touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }).then(() => {}),
    up: (_page, touch) => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).then(() => {}),
  },
  // Space sends no pointer event: it’s down from its keydown to the keyup it clicks on.
  { name: 'Space', down: (page) => page.keyboard.down(' '), up: (page) => page.keyboard.up(' ') },
  {
    name: 'a mouse press',
    down: async (page, _touch, at) => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
    },
    up: (page) => page.mouse.up(),
  },
];

// A press within TAP_MS of a touch with no click is a press of its own: the touch’s timer doesn’t end it (dom.mjs).
for (const second of SECOND)
  test(`375 px: ${second.name} soon after a touch with no click holds a picture while it’s down`, async ({ page }) => {
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
      // When the touch lifted, and when the next press went down after it.
      addEventListener('pointerup', (e) => e.pointerType === 'touch' && (w.lifted = e.timeStamp), true);
      for (const type of ['pointerdown', 'keydown']) addEventListener(type, (e) => w.lifted !== undefined && (w.next ??= e.timeStamp), true);
    });
    const { monday, release } = await openHeld(app, page, KINDS[0], false);
    const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // Space clicks what has the focus, and a touch with no click doesn’t move it.
    await monday.focus();
    const touch = await page.context().newCDPSession(page);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    await release();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await second.down(page, touch, at);
    const downAt = Date.now();
    const gap = await page.evaluate(() => /** @type {any} */ (window).next - /** @type {any} */ (window).lifted);
    expect(gap, `${second.name} went down within TAP_MS of the lift`).toBeLessThan(350);
    await expect.poll(() => Date.now() - downAt, { message: `${second.name} stays down past TAP_MS` }).toBeGreaterThan(700);
    expect(await KINDS[0].shown(page), `still held while ${second.name} is down`).toBe(false);
    await second.up(page, touch);
    await expect.poll(() => KINDS[0].shown(page), { message: `its height once ${second.name} ends`, timeout: 1000 }).toBe(true);
  });

// TAP_MS counts from the last finger’s lift: one finger lifting while another is down doesn’t end the press.
test('375 px: a second finger still down as the first lifts holds a picture until it lifts too', async ({ page }) => {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    addEventListener('touchend', (e) => e.preventDefault(), { passive: false });
    w.fingers = 0;
    addEventListener('pointerdown', (e) => e.pointerType === 'touch' && w.fingers++, true);
    addEventListener('pointerup', (e) => e.pointerType === 'touch' && w.fingers--, true);
  });
  const { monday, release } = await openHeld(app, page, KINDS[0], false);
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
  const a = { id: 0, x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const b = { id: 1, x: box.x + box.width / 2, y: box.y + box.height + 40 };
  const touch = await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
  await release();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a, b] });
  // A touchEnd that names points lifts those alone.
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [a] });
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).fingers), { message: 'the first finger lifted, the second is down' }).toBe(1);
  const liftedAt = Date.now();
  await expect.poll(() => Date.now() - liftedAt, { message: 'the second finger stays down past TAP_MS' }).toBeGreaterThan(700);
  expect(await KINDS[0].shown(page), 'still held while the second finger is down').toBe(false);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(() => KINDS[0].shown(page), { message: 'its height once the last finger lifts', timeout: 1000 }).toBe(true);
});
