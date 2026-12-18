// The slow-picture safeguard at its edges (designs/review-media-cases.md, “SVG and AVIF”, 3.28–3.31): what counts
// against a picture and what doesn’t, what a page that’s lost leaves behind, and an image block’s picture.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { mediaRoom } from './review-media.mjs';
import { busyPage, drawn, PICTURE, room, said, slowPictures } from './review-svg-slow.mjs';

/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-svg-slow-cases');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

test('#2219 a picture shown while the page is busy with other work is drawn at the next opening; a slow one still isn’t', async ({ page }) => {
  await busyPage(page, 2500);
  await slowPictures(page, 2500);
  const r = m.room('Busy');
  await m.put('plan.svg', PICTURE);
  await m.put('slow-plan.svg', PICTURE);
  // Far apart, so each is drawn in a frame of its own: a frame both are drawn in is held against both.
  const lines = 'A line.\n\n'.repeat(120);
  await r.send('show_block', `![The plan](plan.svg)\n\n${lines}![The slow plan](slow-plan.svg)\n\nAfter it.`, ['plan.svg', 'slow-plan.svg']);
  const block = await r.open(page);
  const into = (/** @type {string} */ name) => block.getByRole('img', { name, includeHidden: true }).evaluate((img) => img.scrollIntoView({ block: 'center' }));
  await into('The plan');
  await drawn(block);
  await into('The slow plan');
  await expect(block.getByRole('img', { name: 'The slow plan' })).toHaveAttribute('data-drawn', '', { timeout: 15_000 });
  await page.reload();
  const again = await r.open(page);
  await expect(again.locator('.img-failed', { hasText: '“The slow plan” takes too long to draw.' })).toBeAttached();
  await again.getByRole('img', { name: 'The plan', includeHidden: true }).evaluate((img) => img.scrollIntoView({ block: 'center' }));
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture whose page was hidden while it drew isn’t held against it', async ({ page }) => {
  await slowPictures(page, 2500, true);
  const r = await room(m, 'Away', 'slow-plan.svg');
  await drawn(await r.open(page));
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture still loading when its page is lost is drawn at the next opening', async ({ context }) => {
  const r = await room(m, 'Loading', 'plan.svg');
  const first = await context.newPage();
  /** @type {() => void} */
  let asked = () => {};
  const loading = new Promise((done) => {
    asked = () => done(undefined);
  });
  // Its file never comes, and the page ends with no pagehide, as a tab the browser discards does.
  await first.route('**/files/plan.svg*', () => asked());
  await first.addInitScript(() => addEventListener('pagehide', (e) => e.stopImmediatePropagation(), true));
  await r.open(first);
  await loading;
  await expect(first.locator('img.md-img')).toHaveCount(1);
  await first.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await first.close();

  const page = await context.newPage();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

/** Opens a conversation that has no review. @param {import('@playwright/test').Page} page @param {string} threadId */
async function opened(page, threadId) {
  await page.goto(`${m.app.origin}/#/t/${threadId}`);
  await synced(page, m.app);
}

test('#2219 an image block’s SVG whose page was closed while it held the page says so at the next opening', async ({ context }) => {
  const file = join(m.app.root, 'data', 'media', 'slow-block.svg');
  await writeFile(file, PICTURE);
  const r = m.room('Image block');
  const [se] = arrange.sessionsIn(m.app.rt, r.t.id);
  const block = { id: 'cover', type: 'image', version: 1, fallback: 'The cover', src: `${m.app.origin}/media/slow-block.svg`, alt: 'The cover' };
  const shown = await m.app.rt.toolsFor(se.id).show_block({ block }, {});
  expect(shown.ok, shown.message).toBe(true);
  const first = await context.newPage();
  await slowPictures(first, 60_000);
  const holding = first.waitForRequest('**/holding');
  await opened(first, r.t.id);
  await holding;
  await first.close();

  const page = await context.newPage();
  await opened(page, r.t.id);
  const words = page.locator('.img-block .img-failed');
  await expect(words).toHaveText('“The cover” takes too long to draw. Download slow-block.svg Draw it anyway');
  await words.getByRole('button', { name: 'Draw it anyway The cover' }).click();
  await expect(page.locator('.img-block').getByRole('img', { name: 'The cover' })).toHaveAttribute('data-drawn', '', { timeout: 10_000 });
});
