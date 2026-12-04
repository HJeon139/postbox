// Two presses at one point (#2102’s review): the second as soon as what is under the pointer has changed, which is
// when a second press lands on a control the person hasn’t seen. For the specs of app/js/press-once.mjs’s place guard.

import { expect } from '@playwright/test';

/**
 * Clicks the control, then clicks the same point again once another control, or the same one under another name, is
 * there. Gives both names. @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} control
 */
export async function twiceAtOnePoint(page, control) {
  await control.scrollIntoViewIfNeeded();
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await control.boundingBox());
  const at = /** @type {const} */ ([box.x + box.width / 2, box.y + box.height / 2]);
  const under = () =>
    page.evaluate(([x, y]) => {
      const c = document.elementFromPoint(x, y)?.closest('button, [role="button"]');
      return c ? (c.getAttribute('aria-label') ?? c.textContent ?? '').trim() : null;
    }, at);
  const first = await under();
  expect(first, 'the control is under the point to press').not.toBeNull();
  await page.mouse.click(...at);
  await expect.poll(under, { message: `what is under the pointer to change from “${first}”`, intervals: [20] }).not.toBe(first);
  const second = await under();
  await page.mouse.click(...at);
  return { first, second };
}

/** Counts the page’s POSTs to addresses that match. @param {import('@playwright/test').Page} page @param {RegExp} url */
export function posts(page, url) {
  let n = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && url.test(r.url())) n++;
  });
  return () => n;
}
