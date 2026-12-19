// An app’s review with more marked regions than its item has (#2217, designs/architecture/review-move.md, “The page”): a
// region marked while the rest load takes a number no other has, and its box keeps the words and the focus.

import { expect, test } from '@playwright/test';
import { reviewItem } from '../review-item.mjs';
import { settled, synced } from './postbox.mjs';
import { drag, frameSize, regionRoom } from './review-app-region-fixture.mjs';
import { reviewPages } from './review-moved.mjs';

const room = regionRoom('review-moved-app');

test('25 regions: 20 at once, all once the draft’s pages are in, and one marked meanwhile is region 26', async ({ page }) => {
  const r = await room.review(page);
  const { rt } = room.app;
  const where = /** @type {RegExpMatchArray} */ (page.url().match(/#\/t\/([^/?]+)/))[1];
  const size = await frameSize(r.block);
  const region = (/** @type {number} */ i) => ({ x: 5 + (i % 5) * 60, y: 5 + Math.floor(i / 5) * 50, w: 40, h: 30, ...size, version: 1 });
  const comments = Array.from({ length: 25 }, (_v, i) => ({ anchor: `region ${i + 1}`, text: `Region note ${i + 1}.`, region: region(i) }));
  await rt.act(where, r.item().id, 'submit', { verdict: 'comment', comments });
  const rest = await reviewPages(page);
  const letGo = rest.hold();
  await page.reload();
  await synced(page, room.app);
  const marks = r.block.locator('.rv-marks .rv-region');
  await expect(marks).toHaveCount(20);
  await expect(r.block.locator('.rv-rest')).toHaveText('Loading comments');
  // The app has its height once it has loaded again: before that, a drag measured on it starts below it.
  await expect.poll(() => frameSize(r.block)).toEqual(size);
  await settled(page);
  await r.block.getByRole('button', { name: 'Mark a part of the app' }).click();
  await drag(page, r.block, [0.6, 0.6], [0.9, 0.95]);
  const box = r.block.getByRole('textbox', { name: /^Comment on region/ });
  await expect(box).toBeFocused();
  await page.keyboard.type('Half of ');
  letGo();
  await expect(marks).toHaveCount(26);
  await expect(box).toBeFocused();
  await page.keyboard.type('a note');
  await expect(box).toHaveValue('Half of a note');
  await page.keyboard.press('Control+Enter');
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await synced(page, room.app);
  await expect.poll(() => reviewItem(rt, where, r.item()).block.threads.length).toBe(26);
  expect(new Set(reviewItem(rt, where, r.item()).block.threads.map((/** @type {any} */ t) => t.anchor)).size, 'each its own region').toBe(26);
  await expect(marks).toHaveCount(26);
  expect(rest.asked()).toBe(1);
});
