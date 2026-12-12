// Running an outbox message’s tries on the page’s clock, for the outbox specs.

import { expect } from '@playwright/test';

/**
 * Runs the page’s clock past each wait between tries, and returns once the last try has failed in the page. The next
 * try’s timer starts only then, in real time: one run of the clock across several tries can pass before the timer
 * exists. The row says “Sending” while a try is on its way, and “Not sent yet” once it has failed.
 * @param {import('@playwright/test').Page} page
 * @param {import('@playwright/test').Locator} row  the message’s row in the composer
 * @param {() => number} posts  how many tries have left the page
 * @param {{ from: number, waits: number[] }} tries  the tries already made, and the wait before each one after
 */
export async function runTries(page, row, posts, { from, waits }) {
  for (const [i, wait] of waits.entries()) {
    const n = from + i + 1;
    await expect(row, `try ${n - 1} has failed`).toContainText('Not sent yet');
    // The page’s clock also runs in real time, so a slow runner may have made this try already.
    if (posts() < n) await page.clock.runFor(wait);
    await expect.poll(posts, { message: `try ${n}, ${wait / 1000} s on` }).toBe(n);
  }
  await expect(row, 'the last try has failed').toContainText('Not sent yet');
}

/** The waits before the quick tries after the first (RETRY_MS, app/js/outbox.mjs), and before each slow one. */
export const QUICK = [1000, 2000, 4000, 8000];
export const SLOW = 30_000;
