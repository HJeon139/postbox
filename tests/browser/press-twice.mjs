// Two presses at one point, the pointer at rest between them (#2102’s review): the second once the first press’s
// change has reached the page, which is when a second press lands on whatever the redraw put there. For the specs of
// app/js/press-still.mjs.

import { expect } from '@playwright/test';

/** The name of the control under a point, as the person reads it, or null when there’s none to press there. */
export const controlAt = (page, at) =>
  page.evaluate(([x, y]) => {
    const c = document.elementFromPoint(x, y)?.closest('button, [role="button"]');
    return c ? (c.getAttribute('aria-label') ?? c.textContent ?? '').trim() : null;
  }, at);

/**
 * Clicks the control, waits for `changed`, then clicks the same point again without moving the pointer. Gives the
 * point, and what was under it at each press.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} control
 * @param {() => Promise<unknown>} changed  resolves once the first press’s change is on the page
 */
export async function twiceAtOnePoint(page, control, changed) {
  await control.scrollIntoViewIfNeeded();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await control.boundingBox());
  const at = /** @type {[number, number]} */ ([box.x + box.width / 2, box.y + box.height / 2]);
  const first = await controlAt(page, at);
  expect(first, 'the control is under the point to press').not.toBeNull();
  await page.mouse.click(...at);
  await changed();
  const second = await controlAt(page, at);
  await page.mouse.click(...at);
  return { at, first, second };
}

/** Counts the page’s requests of a method to addresses that match. @param {import('@playwright/test').Page} page @param {RegExp} url */
export function posts(page, url, method = 'POST') {
  let n = 0;
  page.on('request', (r) => {
    if (r.method() === method && url.test(r.url())) n++;
  });
  return () => n;
}
