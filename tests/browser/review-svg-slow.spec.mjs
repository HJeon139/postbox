// A picture that takes too long to draw holds the page once (designs/review-media-cases.md, “SVG and AVIF”, 3.28–3.31):
// the next page that would draw it says so in its place, with its download link and Draw it anyway. A picture that
// draws in time, one never seen, and one whose note can’t be kept are drawn as before. The cases at the edges are in
// review-svg-slow-cases.spec.mjs.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { failOnPageErrors } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { mediaRoom } from './review-media.mjs';
import { drawn, PICTURE, room, SAID, said, slowPictures } from './review-svg-slow.mjs';

/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-svg-slow');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

test('#2219 a picture whose page was closed while it held the page says so at the next opening, with its link and Draw it anyway', async ({ context }) => {
  const r = await room(
    m,
    'Closed',
    'slow-plan.svg',
    '![The plan](slow-plan.svg)\n\n[![The linked plan](slow-plan.svg)](https://example.com/plan)\n\nAfter it.',
  );
  const first = await context.newPage();
  await slowPictures(first, 60_000);
  const holding = first.waitForRequest('**/holding');
  await r.open(first);
  await holding;
  await first.close();

  const page = await context.newPage();
  const block = await r.open(page);
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(block, view).click();
    const words = said(block);
    await expect(words, view).toHaveText(`${SAID} Download slow-plan.svg Draw it anyway`);
    await expect(words.getByRole('link', { name: 'Download slow-plan.svg' })).toHaveAttribute('download', 'slow-plan.svg');
    await expect(words.getByRole('button', { name: 'Draw it anyway The plan' })).toBeVisible();
    await expect(block.getByRole('img', { name: 'The plan' })).toHaveCount(0);
    const linked = block.getByRole('button', { name: 'Draw it anyway The linked plan' });
    expect(await linked.evaluate((b) => b.closest('a')), `${view}: a link can’t hold the button`).toBeNull();
  }
});

test('#2219 a picture that took too long to draw says so after a reload, and Draw it anyway draws it here, once', async ({ page }) => {
  await slowPictures(page, 2500);
  const r = await room(m, 'Slow', 'slow-plan.svg');
  const first = await r.open(page);
  await drawn(first);
  r.comment(1);
  await expect(first.getByText('Is this the final run?')).toBeVisible();
  await expect(first.getByRole('img', { name: 'The plan' }), 'drawn again in the page that timed it, it stays a picture').toBeVisible();
  await page.reload();
  const block = await r.open(page);
  const words = said(block);
  await expect(words).toBeVisible();
  const controls = block.getByRole('button', { name: 'Submit review' });
  const below = await controls.boundingBox();

  await words.getByRole('button', { name: 'Draw it anyway The plan' }).click();
  const img = await drawn(block);
  await expect(img, 'focus stays where the button was').toBeFocused();
  expect((await controls.boundingBox())?.y, 'the block’s controls stay below the draft').toBeGreaterThan(below?.y ?? 0);
  r.comment(1);
  await expect(block.getByText('Is this the final run?')).toHaveCount(2);
  await expect(block.getByRole('img', { name: 'The plan' }), 'drawn again with the block, it stays a picture').toBeVisible();
  await expect(said(block)).toHaveCount(0);

  await page.reload();
  await expect(said(await r.open(page)), 'slow again, so the next page says so again').toBeVisible();
});

test('#2219 a picture that draws in time is drawn at the next opening, and holding it until it’s in view moves nothing', async ({ page }) => {
  // Where the draft’s words after the picture are, in the draft, while it’s held and once it’s drawn.
  await page.addInitScript(() => {
    /** @type {any} */ (window).after = [];
    new MutationObserver((records) => {
      for (const { target } of records) {
        const img = /** @type {HTMLImageElement} */ (target);
        const words = [...(img.closest('.md') ?? document).querySelectorAll('p')].find((p) => p.textContent === 'After it.');
        if (words) /** @type {any} */ (window).after.push(words.offsetTop);
      }
    }).observe(document, { subtree: true, attributeFilter: ['data-held', 'data-drawn'] });
  });
  const r = await room(m, 'Quick', 'plan.svg');
  const block = await r.open(page);
  await drawn(block);
  const after = await page.evaluate(() => /** @type {any} */ (window).after);
  expect(after.length, 'seen held, shown and drawn').toBeGreaterThanOrEqual(3);
  expect(new Set(after).size, 'the words after it didn’t move').toBe(1);
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture never scrolled to before its page closed is drawn when it’s scrolled to', async ({ context }) => {
  const lines = 'A line.\n\n'.repeat(120);
  const r = await room(m, 'Below', 'plan.svg', `${lines}![The plan](plan.svg)\n\nAfter it.\n\n${lines}`);
  const first = await context.newPage();
  const block = await r.open(first);
  await first.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(block.locator('img.md-img'), 'out of view, so out of sight').toHaveAttribute('data-held', '');
  await first.close();

  const page = await context.newPage();
  const again = await r.open(page);
  await again.getByText('After it.').scrollIntoViewIfNeeded();
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture from Postbox’s media that took too long, then draws in time, is drawn once Draw it anyway is pressed, and after', async ({ context }) => {
  const file = join(m.app.root, 'data', 'media', 'slow-plan.svg');
  await writeFile(file, PICTURE);
  const r = m.room('Media');
  await r.send('show_block', `![The plan](${m.app.origin}/media/slow-plan.svg)\n\nAfter it.`, []);
  const first = await context.newPage();
  await slowPictures(first, 2500);
  await drawn(await r.open(first));
  await first.close();

  const page = await context.newPage();
  const block = await r.open(page);
  await expect(said(block)).toHaveText(`${SAID} Download slow-plan.svg Draw it anyway`);
  await said(block).getByRole('button', { name: 'Draw it anyway The plan' }).click();
  await drawn(block);
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 with Postbox’s notes of pictures refused by storage, a picture is drawn as before', async ({ page }) => {
  await page.addInitScript(() => {
    // Only these notes: the rest of the page keeps its own.
    const set = Storage.prototype.setItem;
    const get = Storage.prototype.getItem;
    const refused = (/** @type {string} */ key) => key.startsWith('pb-drawing:');
    Storage.prototype.setItem = function (key, value) {
      if (refused(key)) throw new DOMException('Refused', 'QuotaExceededError');
      set.call(this, key, value);
    };
    Storage.prototype.getItem = function (key) {
      if (refused(key)) throw new DOMException('Refused', 'SecurityError');
      return get.call(this, key);
    };
  });
  const r = await room(m, 'Refused', 'plan.svg');
  await drawn(await r.open(page));
});
