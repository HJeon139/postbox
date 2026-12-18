// A long review read a page at a time (#2217, designs/review-cases.md, sheet 9): an older revision’s finished comments
// come 50 at a time as the person asks, and a page that’s slow or fails says so on its button, with what’s drawn kept.

import { expect, test } from '@playwright/test';
import { allowPageError, failOnPageErrors } from './postbox.mjs';
import { again, lines, many, reviewPages, say } from './review-moved.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-pages');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const UNREAD = 'Postbox couldn’t read this review’s comments (EACCES). Check its data folder, then try again.';
const ones = (/** @type {any} */ r) => r.block.locator('.rv-one');
const ids = (/** @type {number} */ n) => Array.from({ length: n }, (_v, i) => `critic-${i + 1}`);

/** A review whose first revision has n finished comments, opened on that revision. @param {import('@playwright/test').Page} page @param {string} title @param {number} n */
async function finishedOnFirst(page, title, n) {
  const r = await room.open(page, title, { content: lines(40) });
  await many(r, n);
  for (let k = 0; k < n; k += 100) await say(r, { resolve: ids(n).slice(k, k + 100) });
  await r.reviseTo(`${lines(40)}\nMore.`, lines(40));
  const rest = await reviewPages(page);
  await again(r, page, room.app);
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menu').getByText('Revision 1', { exact: false }).first().click();
  return { r, rest };
}

test('9.11, 9.2 an older revision with 120 finished comments draws 50, then 50 more and the rest as the person asks', async ({ page }) => {
  const { r, rest } = await finishedOnFirst(page, 'Long ago', 120);
  await expect(ones(r)).toHaveCount(50);
  const more = r.block.getByRole('button', { name: 'Show 70 more comments' });
  await expect(more).toBeVisible();
  expect(rest.asked(), 'its first page').toBe(1);
  await more.click();
  await expect(ones(r)).toHaveCount(100);
  await r.block.getByRole('button', { name: 'Show 20 more comments' }).click();
  await expect(ones(r)).toHaveCount(120);
  await expect(r.block.locator('[data-part^="rest:"]')).toHaveCount(0);
  expect(rest.asked()).toBe(3);
  await expect(ones(r).filter({ hasText: 'Point 0.' })).toHaveCount(1);
  await expect(ones(r).filter({ hasText: 'Point 119.' })).toHaveCount(1);
});

test('9.3 the next page slow, then failing: its button says it’s loading, then the failure, with Try again, and what’s drawn stays', async ({ page }) => {
  const { r, rest } = await finishedOnFirst(page, 'Slow link', 70);
  await expect(ones(r)).toHaveCount(50);
  const letGo = rest.hold(UNREAD);
  allowPageError(page, /status of 503/, { times: 1 });
  await r.block.getByRole('button', { name: 'Show 20 more comments' }).click();
  const loading = r.block.getByRole('button', { name: 'Loading comments' });
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute('aria-disabled', 'true');
  await expect(ones(r)).toHaveCount(50);
  letGo();
  await expect(r.block.getByRole('alert').filter({ hasText: 'didn’t load' })).toContainText(`The rest of the comments didn’t load. ${UNREAD}`);
  await expect(ones(r), 'what’s drawn stays').toHaveCount(50);
  await r.block.getByRole('button', { name: 'Try again' }).click();
  await expect(ones(r)).toHaveCount(70);
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
});
