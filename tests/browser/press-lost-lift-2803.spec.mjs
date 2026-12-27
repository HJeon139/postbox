// #2803: a right-click’s or a pen’s menu can take its lift, so the page never hears it. A touch after it, with no click
// or one that scrolls, lets go soon after its own lift, as with no menu before it, not at the menu’s press’s HOLD_MS
// (pressEnds, app/js/dom.mjs). Each case logs a line “2803 {json}” with its numbers.

import { expect, test } from '@playwright/test';
import { KINDS, openHeld } from './load-press-fixture.mjs';
import { failOnPageErrors, frames, PHONE, startPostbox } from './postbox.mjs';

/** @type {Awaited<ReturnType<typeof startPostbox>>} */
let app;
test.beforeAll(async () => {
  app = await startPostbox('press-lost-lift-2803');
});
test.afterAll(async () => {
  await app?.stop();
});
failOnPageErrors(test);

test.use({ viewport: { width: 375, height: 812 }, ...PHONE });

/** Cancels each touch’s click, as a page that takes a touchend does, so a touch lifts with no click. */
const noClick = () => addEventListener('touchend', (e) => e.preventDefault(), { passive: false });

/** A pen’s press or lift with its barrel button, which opens a menu as a right-click does. @param {number} y */
const pen = (y) => ({ x: 4, y, button: /** @type {const} */ ('right'), clickCount: 1, pointerType: /** @type {const} */ ('pen') });

/**
 * The press whose menu takes its lift, on no control left of the transcript.
 * @type {Record<string, (page: import('@playwright/test').Page, touch: import('@playwright/test').CDPSession, at: { x: number, y: number }) => Promise<void>>}
 */
const LOST = {
  none: async () => {},
  mouse: (page, _touch, at) => page.mouse.click(4, at.y, { button: 'right' }),
  pen: async (_page, touch, at) => {
    await touch.send('Input.dispatchMouseEvent', { ...pen(at.y), type: 'mousePressed', buttons: 2 });
    await touch.send('Input.dispatchMouseEvent', { ...pen(at.y), type: 'mouseReleased', buttons: 0 });
  },
};

/** The touch after it: one with no click on Monday, or one that scrolls the room. */
const TOUCHES = /** @type {const} */ (['no click', 'scroll']);

/**
 * In the page, before its own listeners: loses the lift a menu takes, so none of them hears it, and marks when the
 * menu’s press went down, that a menu opened, and when the touch let go: its pointerup, or a scroll’s pointercancel.
 * @param {string} lost
 */
function loseLift(lost) {
  const w = /** @type {any} */ (window);
  const want = { none: [], mouse: ['pointerup:mouse', 'mouseup'], pen: ['pointerup:pen', 'mouseup'] }[lost];
  const lose = (/** @type {any} */ e) => {
    const i = want.indexOf(e.type === 'pointerup' ? `pointerup:${e.pointerType}` : e.type);
    if (i < 0) return;
    want.splice(i, 1);
    // No click from a lift the page never heard.
    e.preventDefault();
    e.stopImmediatePropagation();
  };
  for (const type of ['pointerup', 'mouseup']) addEventListener(type, lose, true);
  addEventListener('contextmenu', () => (w.menu = true), true);
  addEventListener('pointerdown', (e) => e.pointerType !== 'touch' && (w.lostAt ??= e.timeStamp), true);
  for (const type of ['pointerup', 'pointercancel']) addEventListener(type, (e) => e.pointerType === 'touch' && (w.lifted ??= e.timeStamp), true);
}

/**
 * From the touch’s lift (or cancel) to the first frame that draws the picture at its height, and how long before that
 * lift the menu’s press went down. @param {import('@playwright/test').Page} page
 * @returns {Promise<{ hold: number, lostAge: number | null }>}
 */
const heldAfterLift = (page) =>
  page.evaluate(
    () =>
      new Promise((r) => {
        const w = /** @type {any} */ (window);
        const img = /** @type {HTMLElement} */ (document.querySelector('img.md-img'));
        const tick = () =>
          img.getBoundingClientRect().height > 100
            ? r({ hold: Math.round(performance.now() - w.lifted), lostAge: w.lostAt === undefined ? null : Math.round(w.lifted - w.lostAt) })
            : requestAnimationFrame(tick);
        tick();
      }),
  );

for (const lost of Object.keys(LOST))
  for (const kind of TOUCHES)
    test(`375 px: a touch (${kind}) after a ${lost === 'none' ? 'press with no menu (control)' : `${lost}’s menu that took its lift`} lets go soon after its own lift`, async ({
      page,
    }) => {
      if (kind === 'no click') await page.addInitScript(noClick);
      await page.addInitScript(loseLift, lost);
      const { monday, release } = await openHeld(app, page, KINDS[0], false);
      const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const touch = await page.context().newCDPSession(page);

      await LOST[lost](page, touch, at);
      expect(await page.evaluate(() => /** @type {any} */ (window).menu === true), 'the page heard a menu open').toBe(lost !== 'none');
      const from = kind === 'scroll' ? { x: 187, y: 500 } : at;
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
      await release();
      expect(await KINDS[0].shown(page), 'held while the touch is down').toBe(false);
      if (kind === 'scroll')
        for (let y = 480; y >= 300; y -= 20) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...from, y }] });
      else await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await expect.poll(() => page.evaluate(() => /** @type {any} */ (window).lifted), { message: 'the touch let go' }).toBeGreaterThan(0);
      const held = await heldAfterLift(page);
      if (kind === 'scroll') await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

      // No click is lost: a click after it, where Monday is now that the picture has its height, presses Monday.
      await monday.click();
      const clicked = await expect(monday)
        .toHaveAttribute('aria-pressed', 'true')
        .then(
          () => true,
          () => false,
        );
      console.log(`2803 ${JSON.stringify({ lost, kind, lag: Number(process.env.POSTBOX_STREAM_LAG) || 0, ...held, clicked })}`);
      expect(clicked, 'no click lost').toBe(true);
      expect(held.hold, 'let go soon after the touch’s own lift, not at the menu’s press’s HOLD_MS').toBeLessThan(1000);
    });

/**
 * A contextmenu that ends no press, while an input is down on Monday and its picture lands: a touch’s long-press that
 * comes as a plain MouseEvent (as in Safari and Firefox), a right-click whose menu the page cancels while the left
 * button is down, and the keyboard’s menu key (button -1) while a mouse is down. Each still holds the press until its
 * own lift, and that lift clicks Monday.
 * @typedef {{ page: import('@playwright/test').Page, touch: import('@playwright/test').CDPSession, at: { x: number, y: number }, monday: import('@playwright/test').Locator }} Ctx
 * @type {Record<string, { cancel?: boolean, down: (c: Ctx) => Promise<unknown>, menu: (c: Ctx) => Promise<unknown>, up: (c: Ctx) => Promise<unknown> }>}
 */
const KEPT = {
  'a touch’s long-press menu as a MouseEvent': {
    down: ({ touch, at }) => touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] }),
    menu: ({ monday }) => monday.evaluate((n) => n.dispatchEvent(new MouseEvent('contextmenu', { button: 2, bubbles: true, cancelable: true }))),
    up: ({ touch }) => touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }),
  },
  'a right-click’s menu the page cancels': {
    cancel: true,
    down: async ({ page, at }) => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
    },
    menu: ({ page }) => page.mouse.down({ button: 'right' }),
    up: async ({ page }) => {
      await page.mouse.up();
      await page.mouse.up({ button: 'right' });
    },
  },
  'the menu key': {
    down: async ({ page, at }) => {
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
    },
    menu: ({ page }) => page.keyboard.press('ContextMenu'),
    up: ({ page }) => page.mouse.up(),
  },
};

for (const [name, c] of Object.entries(KEPT))
  test(`375 px: ${name} keeps the press down on Monday until its own lift, which clicks it`, async ({ page }) => {
    if (c.cancel) await page.addInitScript(() => addEventListener('contextmenu', (e) => e.preventDefault()));
    await page.addInitScript(() => addEventListener('contextmenu', () => /** @type {any} */ ((window.menu = true)), true));
    const { monday, release } = await openHeld(app, page, KINDS[0], false);
    const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await monday.boundingBox());
    const ctx = { page, touch: await page.context().newCDPSession(page), at: { x: box.x + box.width / 2, y: box.y + box.height / 2 }, monday };

    await c.down(ctx);
    await release();
    await c.menu(ctx);
    // A press the menu ends has ended two tasks after it, since the menu lifts in one and the lift ends it in the next.
    await page.evaluate(() => new Promise((r) => setTimeout(() => setTimeout(r))));
    await frames(page);
    expect(await page.evaluate(() => /** @type {any} */ (window).menu === true), 'the page heard the menu').toBe(true);
    expect(await KINDS[0].shown(page), 'held through the menu while its input is down').toBe(false);
    await c.up(ctx);
    await expect(monday, 'its own lift clicks Monday').toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => KINDS[0].shown(page), { message: 'let go after the lift' }).toBe(true);
  });
