// What is under the point of a press, frame by frame, for the specs of app/js/press-still.mjs (#2102’s review). The
// second press of a quick double lands within a second of the first, on whatever the page has put there by then: so
// each case presses once and reads what was at that point in every frame of that second, however fast the machine
// is. A change that reaches the page later than that is past the double press, and the case passes without it.

import { expect } from '@playwright/test';

/** The name of the control under a point, as the person reads it, or null when there’s none to press there. */
export const controlAt = (page, at) =>
  page.evaluate(([x, y]) => {
    const c = document.elementFromPoint(x, y)?.closest('button, [role="button"]');
    return c ? (c.getAttribute('aria-label') ?? c.textContent ?? '').trim() : null;
  }, at);

/** For how long after a press what’s under it is read by default: just short of an empty place’s bound (press-still.mjs, SLOT_MS). */
const WATCHED_MS = 900;

/**
 * Presses the control, by a click of the mouse or a tap, and from that frame on notes the control under the point.
 * Gives the point, and `seen()`: the names seen there while a second press could still be the first one’s double.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} control @param {'click' | 'tap'} [by]
 */
export async function pressAndWatch(page, control, by = 'click') {
  await control.scrollIntoViewIfNeeded();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await control.boundingBox());
  const at = /** @type {[number, number]} */ ([box.x + box.width / 2, box.y + box.height / 2]);
  expect(await controlAt(page, at), 'the control is under the point to press').not.toBeNull();
  await page.evaluate(([x, y]) => {
    const w = /** @type {any} */ (window);
    w.underPress = [];
    // From the press itself, heard ahead of every handler, to the bound.
    addEventListener(
      'pointerdown',
      () => {
        const from = performance.now();
        const note = () => {
          const c = document.elementFromPoint(x, y)?.closest('button, [role="button"]');
          w.underPress.push([Math.round(performance.now() - from), c ? (c.getAttribute('aria-label') ?? c.textContent ?? '').trim() : null]);
          if (performance.now() - from < 1500) requestAnimationFrame(note);
        };
        requestAnimationFrame(note);
      },
      { capture: true, once: true },
    );
  }, at);
  if (by === 'tap') await page.touchscreen.tap(...at);
  else await page.mouse.click(...at);
  /** @returns {Promise<(string | null)[]>} each name seen at the point within `within` ms of the press, once each */
  const seen = async (within = WATCHED_MS) => {
    await page.waitForFunction(() => /** @type {any} */ (window.underPress.at(-1)?.[0] ?? 0) >= 1000, null, { polling: 'raf' });
    const all = /** @type {[number, string | null][]} */ (await page.evaluate(() => /** @type {any} */ (window).underPress));
    return [...new Set(all.filter(([ms]) => ms < within).map(([, name]) => name))];
  };
  return { at, seen };
}

/** Counts the page’s requests of a method to addresses that match. @param {import('@playwright/test').Page} page @param {RegExp} url */
export function posts(page, url, method = 'POST') {
  let n = 0;
  page.on('request', (r) => {
    if (r.method() === method && url.test(r.url())) n++;
  });
  return () => n;
}
