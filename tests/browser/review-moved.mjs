// What the specs of a review with only some of its comments on the page share (#2217, designs/review-cases.md, sheet 7):
// @critic’s comments by the dozen, and a hold on the page’s request for the rest.

import { expect } from '@playwright/test';
import { synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';

/** A draft of n lines, each its own. @param {number} n */
export const lines = (n) => Array.from({ length: n }, (_v, i) => `Line ${i + 1} of the plan.`).join('\n');
/** @param {any} r @param {string} id */
export const threadOf = (r, id) => r.block.locator(`[data-thread="${id}"]`);
/** @param {any} r @param {string} id */
export const lineOf = (r, id) => threadOf(r, id).locator('.rv-one');

/** @critic’s review_block. @param {any} r @param {any} args */
export async function say(r, args) {
  const got = await r.tools('critic').review_block({ blockId: r.blockId, ...args });
  expect(got.ok, got.message).toBe(true);
}
/** n comments of @critic’s, each on a line of the first 40. @param {any} r @param {number} n @param {number} [from]  how many came before */
export async function many(r, n, from = 0) {
  for (let k = 0; k < n; k += 50) {
    const comments = Array.from({ length: Math.min(50, n - k) }, (_v, i) => ({ line: 1 + ((from + k + i) % 40), text: `Point ${from + k + i}.` }));
    await say(r, { comments });
  }
}

/** Loads the page again, with the review in Lines. @param {any} r @param {import('@playwright/test').Page} page @param {any} app */
export async function again(r, page, app) {
  await page.reload();
  await synced(page, app);
  await viewRadio(r.block, 'Lines').click();
}

/**
 * The page’s requests for pages of a review: how many it made, and what becomes of them. hold() keeps them until let go,
 * then answers them, or fails them as hold(why) says; fail(why) answers each as the server would one it can’t read. @param {import('@playwright/test').Page} page
 */
export async function reviewPages(page) {
  let asked = 0;
  /** @type {((route: import('@playwright/test').Route) => Promise<any>) | null} */
  let answer = null;
  await page.route(/\/api\/threads\/[^/]+\/items\/[^/]+\/review(\?|$)/, async (route) => {
    asked++;
    await (answer ?? ((/** @type {any} */ r) => r.continue()))(route);
  });
  return {
    asked: () => asked,
    /** @param {string} [failing]  what the held ones fail with once let go, rather than their answer */
    hold(failing) {
      let open = () => {};
      const opened = new Promise((ok) => (open = () => ok(undefined)));
      answer = async (route) => {
        // Read as it’s asked for, so what lands meanwhile isn’t in it.
        const got = await route.fetch();
        await opened;
        await route.fulfill(failing === undefined ? { response: got } : { status: 503, json: { error: failing } });
      };
      return () => {
        answer = null;
        open();
      };
    },
    fail(/** @type {string} */ error) {
      answer = (route) => route.fulfill({ status: 503, json: { error } });
      return () => (answer = null);
    },
  };
}
