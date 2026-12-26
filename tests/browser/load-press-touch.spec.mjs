// #2776: a touch with no click lets go TAP_MS after its last finger lifts (pressEnds, dom.mjs), but not while Space, a
// mouse or a pen is down: one held on a control keeps what’s below from moving until it lifts,
// and a press that takes over from a lifted touch holds for HOLD_MS of its own.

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

// From #2776’s comments: a press that takes over from a touch lifted with no click holds for HOLD_MS of its own, not
// for what was left of the touch’s.
for (const press of PRESSES)
  test(`375 px: ${press.name} soon after a touch held 2.7 s with no click holds a picture past that touch’s HOLD_MS`, async ({ page }) => {
    await page.addInitScript(noClick);
    await page.addInitScript(() => {
      const w = /** @type {any} */ (window);
      // When the touch lifted, and when the next press went down after it.
      addEventListener('pointerup', (e) => e.pointerType === 'touch' && (w.lifted ??= e.timeStamp), true);
      for (const type of ['pointerdown', 'keydown']) addEventListener(type, (e) => w.lifted !== undefined && (w.next ??= e.timeStamp), true);
    });
    const { monday, release, at, touch } = await held(page);
    await monday.focus();
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
    const touchedAt = Date.now();
    await release();
    await expect.poll(() => Date.now() - touchedAt, { message: 'the touch held 2.7 s', intervals: [50] }).toBeGreaterThan(2700);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await press.down(page, touch, at);
    const gap = await page.evaluate(() => /** @type {any} */ (window).next - /** @type {any} */ (window).lifted);
    expect(gap, `${press.name} went down within TAP_MS of the lift`).toBeLessThan(350);
    await expect.poll(() => Date.now() - touchedAt, { message: 'past the touch’s HOLD_MS', intervals: [50] }).toBeGreaterThan(3600);
    expect(await KINDS[0].shown(page), `still held while ${press.name} is down`).toBe(false);
    await press.up(page, touch, at);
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

/** How long after window.lifted, a pointerup’s timeStamp, the picture first draws at its height. */
const shownAfterLift = (/** @type {import('@playwright/test').Page} */ page) =>
  page.evaluate(
    () =>
      new Promise((r) => {
        const img = /** @type {HTMLElement} */ (document.querySelector('img.md-img'));
        const tick = () => (img.getBoundingClientRect().height > 100 ? r(performance.now() - /** @type {any} */ (window).lifted) : requestAnimationFrame(tick));
        tick();
      }),
  );

// A lift the page never hears (#2776 case 2’s first half, emulated): the next tap is a gesture of its own, so it lets
// go TAP_MS after its own lift, not when the lost one’s HOLD_MS runs out.
test('375 px: a tap with no click after a touch whose lift the page never heard lets go TAP_MS after it lifts', async ({ page }) => {
  await page.addInitScript(noClick);
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    let lost = false;
    const lose = (/** @type {PointerEvent} */ e) => {
      if (e.pointerType !== 'touch') return;
      // Added before the page’s own listeners, so none of them hears the first touch’s lift.
      if (!lost) {
        lost = true;
        e.stopImmediatePropagation();
      } else w.lifted = e.timeStamp;
    };
    addEventListener('pointerup', lose, true);
  });
  const { release, at, touch } = await held(page);
  // Left of the transcript, on no control.
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 4, y: at.y }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  await release();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  expect(await shownAfterLift(page), 'TAP_MS after its own lift, not the lost touch’s HOLD_MS').toBeLessThan(1000);
});

// Space’s keyup goes where the focus is: once the window loses it, the page never hears Space lift. A mouse press held
// with it lets go at its own lift.
test('375 px: a mouse press held with Space lets go at its lift when the window lost the focus with Space down', async ({ page }) => {
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    addEventListener('blur', (e) => e.target === window && (w.blurred = true));
    addEventListener('pointerup', (e) => e.pointerType === 'mouse' && (w.lifted = e.timeStamp), true);
  });
  const { monday, release, at } = await held(page);
  // A frame to take the focus, as an app’s does, at the top of the screen and away from the choice.
  await page.evaluate(() => {
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts');
    f.srcdoc = '<button>In the app</button>';
    Object.assign(f.style, { position: 'fixed', top: '0', left: '0', width: '200px', height: '60px' });
    document.body.append(f);
    return new Promise((r) => f.addEventListener('load', r));
  });
  await monday.focus();
  await page.keyboard.down(' ');
  await release();
  await page.mouse.move(4, at.y);
  await page.mouse.down();
  await page.evaluate(() => /** @type {HTMLIFrameElement} */ (document.querySelector('body > iframe[srcdoc]')).contentWindow?.focus());
  await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).blurred), { message: 'the window lost the focus' }).toBe(true);
  expect(await KINDS[0].shown(page), 'held while the mouse is down').toBe(false);
  await page.mouse.up();
  expect(await shownAfterLift(page), 'at the mouse’s lift, not Space’s HOLD_MS').toBeLessThan(1000);
  await page.keyboard.up(' ');
});

// A press whose HOLD_MS ran out with a mouse down forgets it: a later tap with no click is a press of its own.
test('375 px: a tap with no click after a mouse held past HOLD_MS lets go TAP_MS after it lifts', async ({ page }) => {
  await page.addInitScript(noClick);
  await page.addInitScript(() => addEventListener('pointerup', (e) => e.pointerType === 'touch' && /** @type {any} */ ((window.lifted = e.timeStamp)), true));
  const { release, at, touch } = await held(page);
  await page.mouse.move(4, at.y);
  await page.mouse.down();
  await release();
  await expect.poll(() => KINDS[0].shown(page), { message: 'HOLD_MS ran out with the mouse down', timeout: 5000 }).toBe(true);
  await page.mouse.up();
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  // The picture already has its height, so what waits for this press is a probe of after-press.mjs’s own.
  await page.evaluate(() =>
    import('/app/js/after-press.mjs').then(({ afterPress }) => afterPress('probe', () => /** @type {any} */ ((window.ranAt = performance.now())))),
  );
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const ran = () => page.evaluate(() => /** @type {any} */ (window).ranAt - /** @type {any} */ (window).lifted);
  await expect.poll(ran, { message: 'it ran once the tap’s press ended', timeout: 5000 }).toBeGreaterThanOrEqual(340);
  expect(await ran(), 'TAP_MS after the tap lifts').toBeLessThan(1000);
});

// A right-click’s menu can take the mouse’s lift (live-press.mjs), and a touch’s can be lost too (#2800, emulated). A
// press after it that isn’t a touch with no click lets go at its own lift, not when the lost one’s HOLD_MS runs out.
for (const [lost, next] of [
  ['mouse', PRESSES[1]],
  ['mouse', PRESSES[3]],
  ['touch', PRESSES[1]],
  ['touch', PRESSES[2]],
  ['touch', PRESSES[3]],
])
  test(`375 px: ${next.name} after a ${lost} whose lift the page never heard lets go at its own lift`, async ({ page }) => {
    await page.addInitScript(noClick);
    await page.addInitScript((lost) => {
      const w = /** @type {any} */ (window);
      w.lost = 0;
      // Added before the page’s own listeners, so none of them hears the first lift, nor a mouse’s mouseup after it.
      const lose = (/** @type {any} */ e) => {
        const by = e.type === 'mouseup' ? 'mouse' : e.pointerType;
        if (by === lost && w.lost < (lost === 'mouse' ? 2 : 1)) {
          w.lost++;
          e.stopImmediatePropagation();
        } else if (e.type !== 'mouseup' && (e.type === 'pointerup' || e.key === ' ')) w.lifted = e.timeStamp;
      };
      for (const type of ['pointerup', 'mouseup', 'keyup']) addEventListener(type, lose, true);
    }, lost);
    const { monday, release, at, touch } = await held(page);
    await monday.focus();
    // Left of the transcript, on no control.
    if (lost === 'mouse') await page.mouse.click(4, at.y, { button: 'right' });
    else {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 4, y: at.y }] });
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    // A right-click on no control takes the focus Space needs.
    await monday.focus();
    await next.down(page, touch, at);
    await release();
    expect(await KINDS[0].shown(page), `held while ${next.name} is down`).toBe(false);
    await next.up(page, touch, at);
    expect(await shownAfterLift(page), 'at its own lift').toBeLessThan(1000);
  });

// Space’s own press ends as the window loses the focus: its keyup goes elsewhere, so nothing else would end it.
test('375 px: Space held as the window loses the focus lets a picture take its height then', async ({ page }) => {
  const { monday, release } = await held(page);
  await monday.focus();
  await page.keyboard.down(' ');
  await release();
  expect(await KINDS[0].shown(page), 'held while Space is down').toBe(false);
  await page.evaluate(() => dispatchEvent(new FocusEvent('blur')));
  await expect.poll(() => KINDS[0].shown(page), { message: 'its height, well before HOLD_MS', timeout: 1000 }).toBe(true);
  await page.keyboard.up(' ');
});

// Only a touch waits TAP_MS for a click: a mouse, a pen and Space let go at their lift. The order of two timers tells
// it, not the time taken, so a busy machine can’t fail it.
for (const press of PRESSES.slice(1))
  test(`375 px: ${press.name} lets go as it lifts, with no wait for a tap’s click`, async ({ page }) => {
    const { monday, at, touch } = await held(page);
    await monday.focus();
    await press.down(page, touch, at);
    await page.evaluate(async () => {
      const w = /** @type {any} */ (window);
      const { afterPress } = await import('/app/js/after-press.mjs');
      w.order = [];
      afterPress('probe', () => w.order.push('let go'));
      // biome-ignore lint/plugin: nothing waits on it; it marks 300 ms after the lift, to be compared with the press’s end.
      const later = () => setTimeout(() => w.order.push('300 ms on'), 300);
      for (const type of ['pointerup', 'keyup']) addEventListener(type, later, { capture: true, once: true });
    });
    expect(await page.evaluate(() => /** @type {any} */ (window).order), 'held while it’s down').toEqual([]);
    await press.up(page, touch, at);
    await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).order), { message: 'it let go first' }).toEqual(['let go', '300 ms on']);
  });
