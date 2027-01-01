// Drives the Work retries’ timers on the page’s clock, for the work-retries specs (#2194).

import { expect } from '@playwright/test';

/** The automatic retries’ delays in ms (RETRY_DELAY, app/js/work-load.mjs). */
const DELAYS = [500, 1000, 2000, 4000];
/**
 * Counts the page’s `work.load` events for turns, and apart from them for the Work pane’s overview, from before it
 * loads: one once a read’s answer is handled, with its retry’s timer set, and one as a retry starts.
 * @param {import('@playwright/test').Page} page
 */
export const countLoads = (page) =>
  page.addInitScript(() => {
    globalThis.turnLoads = 0;
    globalThis.overviewLoads = 0;
    void import('/app/js/client.mjs').then(({ client }) =>
      client.on(({ type, data }) => {
        if (type === 'work.load' && data.turns) globalThis.turnLoads++;
        if (type === 'work.load' && data.overview) globalThis.overviewLoads++;
      }),
    );
  });
/**
 * Runs the page’s clock for exactly each retry’s delay, once the page has set that retry’s timer: it does so when it
 * has handled the failed answer before it, in real time. A retry that comes later than its delay fails here.
 * @param {import('@playwright/test').Page} page @param {() => number} reads  how many reads have left the page
 * @param {number[]} [delays] @param {'turnLoads' | 'overviewLoads'} [loads]  which of countLoads’ counts the reads add to
 */
export async function runRetries(page, reads, delays = DELAYS, loads = 'turnLoads') {
  for (const [k, delay] of delays.entries()) {
    const handled = () => page.evaluate((name) => globalThis[name], loads);
    await expect.poll(handled, { message: `read ${k + 1} has failed` }).toBeGreaterThanOrEqual(2 * k + 1);
    await page.clock.runFor(delay);
    await expect.poll(reads, { message: `retry ${k + 1}, ${delay} ms on` }).toBe(k + 2);
  }
}
