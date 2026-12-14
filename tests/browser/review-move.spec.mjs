// The pass after start moves a review’s comments to their journal while the person has it open (#2217,
// designs/review-cases.md, row 7.37): nothing moves, and no words or focus are lost.

import { expect, test } from '@playwright/test';
import { moveReviews } from '../../server/review-pass.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { lineOf, lines, threadOf, wholeReviews } from './review-moved.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-move');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('7.37 a review moved under the person, with thirty comments and a reply half typed, stays as it is, and asks for nothing', async ({ page }) => {
  const { rt, store } = room.app;
  const r = await room.open(page, 'Moved as they type', { content: lines(40) });
  const threads = Array.from({ length: 30 }, (_v, i) => ({
    id: `critic-${i + 1}`,
    status: ['open', 'open', 'addressed'][i % 3],
    line: i + 1,
    comments: ['Why?', 'Because.', 'Is it so?', 'It is.', 'Fine.'].map((text, k) => ({ author: k % 2 ? '@author' : '@critic', text })),
  }));
  const { id } = r.itemOf();
  arrange.setItem(rt, r.where, id, { block: { ...r.itemOf().block, threads } });
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await lineOf(r, 'critic-20').click();
  await threadOf(r, 'critic-20')
    .getByRole('button', { name: /^Reply/ })
    .click();
  const box = threadOf(r, 'critic-20').getByRole('textbox');
  await page.keyboard.type('Half a thou');
  const rest = await wholeReviews(page);
  const top = await box.evaluate((el) => el.getBoundingClientRect().top);
  const drawn = await r.block.locator('.rv-one').allTextContents();
  await moveReviews(rt);
  expect(store.pending.item(r.where, id).review.counts.comments).toBe(150);
  await synced(page, room.app);
  await page.keyboard.type('ght');
  await expect(box).toHaveValue('Half a thought');
  await expect(box).toBeFocused();
  expect(Math.abs((await box.evaluate((el) => el.getBoundingClientRect().top)) - top)).toBeLessThan(1);
  expect(await r.block.locator('.rv-one').allTextContents()).toEqual(drawn);
  await lineOf(r, 'critic-2').click();
  await expect(threadOf(r, 'critic-2').getByRole('button', { name: 'Show 2 more replies' })).toBeVisible();
  expect(rest.asked()).toBe(0);
});
