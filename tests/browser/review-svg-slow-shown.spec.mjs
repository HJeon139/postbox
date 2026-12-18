// No picture stays out of sight (designs/review-media-cases.md, “SVG and AVIF”, 3.28–3.31): whatever keeps a held
// picture from being shown, it’s shown 2 s after it was first in view, untimed and with nothing noted, and a
// suspect’s turn is given up. A suspect is drawn in a frame of no other picture’s, so it’s charged for itself alone.

import { expect, test } from '@playwright/test';
import { failOnPageErrors } from './postbox.mjs';
import { mediaRoom } from './review-media.mjs';
import { drawn, keptFromScreen, NS, noNaturalSize, room, said, slowPictures, VIEWBOX } from './review-svg-slow.mjs';

/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-svg-slow-shown');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/** A picture small enough that several fit in view. */
const SMALL = `<svg ${NS} width="200" height="150"><rect width="200" height="150" fill="rgb(0,0,255)"/></svg>`;
/** Not held: shown, though perhaps never timed. @param {import('@playwright/test').Locator} img */
const shownAgain = (img) => expect(img).not.toHaveAttribute('data-held', '', { timeout: 10_000 });

test('#2219 a picture nothing will show is shown 2 s after it was first in view, and nothing is noted', async ({ context }) => {
  const r = await room(m, 'Never comes', 'plan.svg');
  const first = await context.newPage();
  // Its file never comes: no load, no error, nothing that would show it.
  await first.route('**/files/plan.svg*', () => {});
  const block = await r.open(first);
  const img = block.locator('img.md-img');
  await expect(img).toHaveAttribute('data-held', '');
  await shownAgain(img);
  await expect(img, 'shown untimed').not.toHaveAttribute('data-drawn', '');
  await first.close();

  const page = await context.newPage();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture that took too long and is now gone says it can’t be shown when Draw it anyway is pressed', async ({ context }) => {
  const r = await room(m, 'Gone since', 'slow-plan.svg');
  const first = await context.newPage();
  await slowPictures(first, 60_000);
  const holding = first.waitForRequest('**/holding');
  await r.open(first);
  await holding;
  await first.close();

  const page = await context.newPage();
  // Postbox no longer has it: the picture fails while its place says it takes too long.
  await page.route('**/files/slow-plan.svg*', (route) => route.fulfill({ status: 404 }));
  const block = await r.open(page);
  await said(block).getByRole('button', { name: 'Draw it anyway The plan' }).click();
  await expect(block.locator('.img-failed', { hasText: '“The plan” can’t be shown: Postbox no longer has the file.' })).toBeVisible();
  await expect(block.locator('img.md-img'), 'no picture left out of sight').toHaveCount(0);
});

test('#2219 a suspect that never reaches the screen gives up its turn, and the next is shown', async ({ page }) => {
  await slowPictures(page, 2500);
  const r = m.room('Turns');
  await m.put('first.svg', SMALL);
  await m.put('slow-second.svg', SMALL);
  await r.send('show_block', '![The first plan](first.svg) ![The second plan](slow-second.svg)\n\nAfter it.', ['first.svg', 'slow-second.svg']);
  const block = await r.open(page);
  for (const name of ['The first plan', 'The second plan'])
    await expect(block.getByRole('img', { name })).toHaveAttribute('data-drawn', '', { timeout: 10_000 });

  // Both are suspects now. The one whose turn comes first is kept from the screen, so it’s never timed.
  const next = await page.context().newPage();
  await keptFromScreen(next);
  const again = await r.open(next);
  for (const name of ['The first plan', 'The second plan']) await shownAgain(again.getByRole('img', { name, includeHidden: true }));
});

test('#2219 a suspect is drawn in a frame of no other picture’s, so a slow new one beside it isn’t charged to it', async ({ context }) => {
  const r = m.room('Beside a suspect');
  await m.put('fast.svg', SMALL);
  await m.put('slow-old.svg', SMALL);
  await m.put('slow-new.svg', SMALL);
  // The new one first, so it’s shown first: the fast suspect would join its frame.
  const draft = '![The new plan](slow-new.svg) ![The fast plan](fast.svg) ![The old plan](slow-old.svg)\n\nAfter it.';
  await r.send('show_block', draft, ['fast.svg', 'slow-old.svg', 'slow-new.svg']);
  // A page draws all three in time, so they’re loaded already when the next page shows them together. Then the first
  // two are suspects, as a slow frame they shared would have left them.
  const first = await context.newPage();
  const block = await r.open(first);
  for (const name of ['The fast plan', 'The old plan', 'The new plan']) await expect(block.getByRole('img', { name })).toHaveAttribute('data-drawn', '');
  await first.evaluate(() => {
    for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (document.querySelectorAll('img[src*="fast.svg"], img[src*="slow-old.svg"]')))
      localStorage.setItem(`pb-drawing:${img.getAttribute('src')}`, 'suspect');
  });

  const page = await context.newPage();
  await slowPictures(page, 2500);
  const second = await r.open(page);
  for (const name of ['The fast plan', 'The old plan', 'The new plan']) await shownAgain(second.getByRole('img', { name, includeHidden: true }));
  // The last frame held is over once the page answers.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));

  const third = await r.open(page);
  await expect(third.getByRole('img', { name: 'The fast plan' }), 'never charged for the slow new one').toBeVisible();
  await expect(third.locator('.img-failed', { hasText: '“The fast plan”' })).toHaveCount(0);
});

test('#2219 a picture with no natural size, drawn again from the cache while this page still draws it, is timed', async ({ page }) => {
  await noNaturalSize(page);
  // The first one shown never reaches the screen, so the page is still drawing it when its block is drawn again.
  await keptFromScreen(page, true);
  const r = m.room('From the cache');
  await m.put('viewbox-plan.svg', VIEWBOX);
  await r.send('show_block', '![The plan](viewbox-plan.svg)\n\nAfter it.', ['viewbox-plan.svg']);
  const block = await r.open(page);
  await expect(block.locator('img.md-img')).not.toHaveAttribute('data-held', '');
  r.comment(1);
  await expect(block.getByText('Is this the final run?')).toBeVisible();
  await expect(block.getByRole('img', { name: 'The plan' }), 'timed, not shown at the deadline').toHaveAttribute('data-drawn', '', { timeout: 10_000 });
});
