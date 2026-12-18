// The slow-picture safeguard at its edges (designs/review-media-cases.md, “SVG and AVIF”, 3.28–3.31): what counts
// against a picture and what doesn’t, and what a page that’s lost leaves behind.

import { expect, test } from '@playwright/test';
import { failOnPageErrors } from './postbox.mjs';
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
