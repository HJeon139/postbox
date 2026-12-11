// Where a topic thread’s panel opens, on the many-revision fixture (tests/browser/review-rounds.mjs): at the top of a
// review waiting on the person (#2211), and otherwise at its end, following it. Moved from review-stability.spec.mjs.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-topic-open');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('a topic thread opens at the top of the review waiting on the person, not past it', async ({ page }) => {
  const r = await room.open(page, 'Opens at the top', { topic: true, revisions: 10 });
  const body = page.locator('.sp-body');
  await expect.poll(() => body.evaluate((b) => b.scrollHeight > 2 * b.clientHeight), { message: 'a review taller than the panel' }).toBe(true);
  await settled(page);
  // The review’s item: its speaker line, then the block.
  const gap = await r.block.evaluate(
    (b) =>
      /** @type {Element} */ (b.closest('[data-key]')).getBoundingClientRect().top - /** @type {Element} */ (b.closest('.sp-body')).getBoundingClientRect().top,
  );
  expect(Math.abs(gap), 'the review’s top at the top of the panel').toBeLessThan(2);
});

test('a topic thread whose newest item is a long message, not a review, opens at its end', async ({ page }) => {
  const r = await room.open(page, 'Long message, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  const long = Array.from({ length: 80 }, (_v, i) => `Finding ${i + 1}: the plan needs a number here.`).join('\n\n');
  arrange.post(room.app.rt, r.where, { kind: 'agent', text: long });
  await page.reload();
  await synced(page, room.app);
  const body = page.locator('.sp-body');
  await expect(body.getByText('Finding 80:')).toBeAttached();
  await expect.poll(() => body.evaluate((b) => b.scrollHeight > 2 * b.clientHeight), { message: 'a message taller than the panel' }).toBe(true);
  await settled(page);
  expect(await body.evaluate((b) => Math.round(b.scrollHeight - b.clientHeight - b.scrollTop)), 'at its end').toBeLessThanOrEqual(2);
});

test('a topic thread whose waiting review is shorter than the panel still follows its end as messages arrive', async ({ page }) => {
  const r = await room.open(page, 'Short, topic', { topic: true, content: '# A short plan\n\nOne paragraph.' });
  await settled(page);
  for (let i = 1; i <= 30; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Note ${i} on the plan.` });
  await synced(page, room.app);
  await expect(page.locator('.sp-body').getByText('Note 30 on the plan.'), 'the newest message in view').toBeInViewport();
});
