// An older revision of a review shows the files it showed then (#2219): it was drawn with today’s, so “before the fix”
// played the fixed run.

import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { png } from '../png.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { clip, mediaRoom } from './review-media.mjs';

/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-files-older');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

const DRAFT = '![The run](clip.mp4)\n\n![The chart](chart.png)';
/** Opens a revision from the review’s menu. @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block @param {number} n */
async function revision(page, block, n) {
  await block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: new RegExp(`^Revision ${n}\\b`) }).click();
}
const widths = (block) => block.locator('img.md-img').evaluateAll((els) => els.map((i) => /** @type {HTMLImageElement} */ (i).naturalWidth));

test('#2219 an older revision shows its own picture and video, the one after it its own, and the newest today’s', async ({ page }) => {
  const r = m.room('Its own files');
  const show = async (tool, width, words) => {
    await m.put('clip.mp4', Buffer.concat([await clip(), Buffer.alloc(width)]));
    await m.put('chart.png', png(width, 40));
    await r.send(tool, `${DRAFT}\n\n${words}`, ['clip.mp4', 'chart.png']);
  };
  await show('show_block', 60, 'Before the fix.');
  const before = r.itemOf().files.map((f) => f.copy);
  await r.send('update_block', `${DRAFT}\n\nReworded.`, ['clip.mp4', 'chart.png']);
  await show('update_block', 90, 'After the fix.');
  const after = r.itemOf().files.map((f) => f.copy);
  const block = await r.open(page);
  await block.getByRole('radio', { name: 'Preview' }).click();
  for (const [n, width, [copy]] of /** @type {[number, number, string[]][]} */ ([
    [1, 60, before],
    [2, 60, before],
    [3, 90, after],
  ])) {
    await revision(page, block, n);
    await expect.poll(() => widths(block), { message: `revision ${n}` }).toEqual([width]);
    await expect(block.locator('video')).toHaveAttribute('src', new RegExp(`copy=${copy}$`));
  }
});

test('#2219 an older revision’s file the review no longer keeps says so at its place', async ({ page }) => {
  const r = m.room('Long replaced');
  for (let i = 0; i < 10; i++) {
    await m.put('chart.png', png(20 + i, 10));
    await r.send(i ? 'update_block' : 'show_block', `![The chart](chart.png)\n\nTry ${i}.`, ['chart.png']);
  }
  const block = await r.open(page);
  await block.getByRole('radio', { name: 'Preview' }).click();
  await revision(page, block, 1);
  await expect(block.locator('.md-img-failed')).toHaveText('“The chart” isn’t shown. It was replaced since, and a review keeps the 8 files it replaced last.');
  await revision(page, block, 2);
  await expect.poll(() => widths(block)).toEqual([21]);
  await synced(page, m.app);
});

test('#2219 an older revision names its file by the path it was sent from then, and says why it was shown without another', async ({ page }) => {
  const r = m.room('Then and now');
  await mkdir(join(m.folder, 'old'), { recursive: true });
  await mkdir(join(m.folder, 'new'), { recursive: true });
  for (const folder of ['old', 'new']) await m.put(`${folder}/chart.png`, png(70, 40));
  await m.put('late.png', 'PK\x03\x04');
  await r.send('show_block', '![The chart](old/chart.png)\n\n![Late](late.png)', ['old/chart.png', 'late.png']);
  await m.put('late.png', png(30, 30));
  await r.send('update_block', '![The chart](new/chart.png)\n\n![Late](late.png)', ['new/chart.png', 'late.png']);
  const block = await r.open(page);
  await block.getByRole('radio', { name: 'Preview' }).click();
  await expect.poll(() => widths(block)).toEqual([70, 30]);
  await revision(page, block, 1);
  await expect.poll(() => widths(block)).toEqual([70]);
  await expect(block.locator('.md-img-failed')).toHaveText(/^“Late” isn’t shown\. It isn’t a PNG/);
});
