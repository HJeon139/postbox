// #2776: a touch with no click lets go TAP_MS after its last finger lifts (pressEnds, dom.mjs), but a press ends only
// once all it has down lifts: Space, a mouse or a pen held on a control keeps what’s below from moving until it lifts.

import { expect, test } from '@playwright/test';
import { KINDS, openHeld, PRESSES } from './load-press-fixture.mjs';
import { failOnPageErrors, PHONE, startPostbox } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('load-press-touch');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test.use({ viewport: { width: 375, height: 812 }, ...PHONE });

/** Cancels each touch’s click, as a page that takes a touchend does, so a touch lifts with no click. */
const noClick = () => addEventListener('touchend', (e) => e.preventDefault(), { passive: false });

/** Opens the room with its picture held, and gives the Monday button, its middle, and a CDP session for touches. */
async function held(page) {
  const opened = await openHeld(app, page, KINDS[0], false);
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await opened.monday.boundingBox());
  const touch = await page.context().newCDPSession(page);
  return { ...opened, at: { x: box.x + box.width / 2, y: box.y + box.height / 2 }, touch };
}

// Case 1 of #2776: a touch elsewhere that lifts with no click while a control is pressed doesn’t end that press.
for (const press of PRESSES.slice(1))
  test(`375 px: ${press.name} held on a control while a touch elsewhere lifts with no click holds a picture until it lifts`, async ({ page }) => {
    await page.addInitScript(noClick);
    const { monday, release, at, touch } = await held(page);
    // Space clicks what has the focus.
    await monday.focus();
    await press.down(page, touch, at);
    await release();
    // Left of the transcript, on no control.
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 4, y: at.y }] });
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    const liftedAt = Date.now();
    await expect.poll(() => Date.now() - liftedAt, { message: 'the touch lifted more than TAP_MS ago', intervals: [50] }).toBeGreaterThan(700);
    expect(await KINDS[0].shown(page), `still held while ${press.name} is down`).toBe(false);
    await press.up(page, touch, at);
    await expect(monday, `${press.name} clicked`).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => KINDS[0].shown(page), { message: `its height once ${press.name} lifts`, timeout: 1000 }).toBe(true);
  });

// A touch that scrolls is canceled and gets no click: its press ends at the pointercancel, while the finger is down.
test('375 px: a touch that scrolls the room lets a picture take its height as the scroll begins', async ({ page }) => {
  const { release, touch } = await held(page);
  const from = { x: 187, y: 500 };
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
  await release();
  for (let y = 480; y >= 300; y -= 20) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...from, y }] });
  await expect.poll(() => KINDS[0].shown(page), { message: 'its height once the touch is canceled, its finger still down', timeout: 1000 }).toBe(true);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
});

// TAP_MS is as long as a tap’s click may take to come: a touch with no click waits that long, and no longer.
test('375 px: a touch with no click lets a picture take its height TAP_MS after it lifts', async ({ page }) => {
  await page.addInitScript(noClick);
  await page.addInitScript(() => addEventListener('pointerup', (e) => e.pointerType === 'touch' && /** @type {any} */ ((window.lifted = e.timeStamp)), true));
  const { release, at, touch } = await held(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await release();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  // From the lift to the first frame that draws the picture at its height.
  const waited = await page.evaluate(
    () =>
      new Promise((r) => {
        const img = /** @type {HTMLElement} */ (document.querySelector('img.md-img'));
        const tick = () => (img.getBoundingClientRect().height > 100 ? r(performance.now() - /** @type {any} */ (window).lifted) : requestAnimationFrame(tick));
        tick();
      }),
  );
  expect(waited, 'it waited for a click that could still come').toBeGreaterThanOrEqual(340);
  expect(waited, 'and no longer: TAP_MS is 350 ms').toBeLessThan(650);
});
