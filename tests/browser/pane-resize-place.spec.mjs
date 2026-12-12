// The thread’s panel follows the window’s width (#2211), so resizing the window wraps a review in it anew. A long review
// is one item, and holding its top moved what the person read or typed in by hundreds of pixels. The view holds the
// comment box they type in, else the line they read (app/js/view-hold.mjs).

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('pane-resize-place');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** Three lines of the draft: what wraps anew between what’s held and the line measured. */
const FEW_LINES = 60;
const topOf = (/** @type {import('@playwright/test').Locator} */ el) => el.evaluate((n) => Math.round(n.getBoundingClientRect().top));
async function resize(page, width, height = 800) {
  await page.setViewportSize({ width, height });
  await settled(page);
}
/**
 * Opens a thread on a review at revision 6 in a window this wide, scrolled so a line past its middle is in the middle
 * of the panel, the pointer over the conversation. Returns the review and that line’s mark.
 */
async function midReview(page, title, width, view = 'Lines') {
  await page.setViewportSize({ width, height: 800 });
  const r = await room.open(page, title, { topic: true, revisions: 6 });
  await viewRadio(r.block, view).click();
  await settled(page);
  const lines = r.block.locator(view === 'Lines' ? '.g-mark[data-line]' : '.rv-preview [data-sl]');
  const line = lines.nth(Math.round((await lines.count()) * 0.55));
  await page.mouse.move(300, 400);
  await line.evaluate((n) => {
    const body = /** @type {Element} */ (n.closest('.sp-body'));
    const r = body.getBoundingClientRect();
    body.scrollTop += n.getBoundingClientRect().top - (r.top + r.height / 2);
  });
  await settled(page);
  return { ...r, line };
}

for (const [from, to] of [
  [1920, 1440],
  [3370, 1440],
]) {
  test(`#2211 the comment box the person types in holds still as the window goes from ${from} to ${to} px and back`, async ({ page }) => {
    const { block, line } = await midReview(page, `Typing, ${from}`, from);
    await line.click();
    const box = block.locator('textarea[data-new-comment]');
    await box.fill('Half a thought');
    // Near the panel’s end, with the pointer gone from it: lines that wrap anew are between its middle and the box.
    await page.mouse.move(300, 400);
    await box.evaluate((n) => {
      const body = /** @type {Element} */ (n.closest('.sp-body'));
      body.scrollTop -= body.getBoundingClientRect().bottom - n.getBoundingClientRect().bottom - 20;
    });
    await settled(page);
    const was = await topOf(box);
    await resize(page, to);
    expect(Math.abs((await topOf(box)) - was), 'the narrower window moved it').toBeLessThanOrEqual(2);
    await expect(box).toBeInViewport();
    await expect(box).toBeFocused();
    await resize(page, from);
    expect(Math.abs((await topOf(box)) - was), 'and back').toBeLessThanOrEqual(2);
  });

  test(`#2211 the line the person reads holds still as the window goes from ${from} to ${to} px and back`, async ({ page }) => {
    const { line } = await midReview(page, `Reading, ${from}`, from);
    const was = await topOf(line);
    await resize(page, to);
    expect(Math.abs((await topOf(line)) - was), 'the narrower window moved it').toBeLessThanOrEqual(FEW_LINES);
    await expect(line).toBeInViewport();
    await resize(page, from);
    expect(Math.abs((await topOf(line)) - was), 'and back').toBeLessThanOrEqual(FEW_LINES);
  });
}

test('#2211 the comment box holds still too when the window’s corner changes its width and height, opened from the keyboard', async ({ page }) => {
  const { block, line } = await midReview(page, 'Typing, corner', 1920);
  await line.focus();
  await page.keyboard.press('Enter');
  const box = block.locator('textarea[data-new-comment]');
  await box.fill('Half a thought');
  await settled(page);
  const was = await topOf(box);
  await resize(page, 1440, 1000);
  expect(Math.abs((await topOf(box)) - was), 'the corner moved it').toBeLessThanOrEqual(2);
});

test('#2211 a line holds still with the pointer in the gap above it, where what’s under the pointer is the whole draft', async ({ page }) => {
  const { line } = await midReview(page, 'Reading, gap', 1920, 'Preview');
  const gap = await line.evaluate((n) => {
    const r = n.getBoundingClientRect();
    for (let y = r.top - 1; y > r.top - 40; y--) {
      const at = document.elementFromPoint(r.left + 40, y);
      if (at?.contains(n) && at.getBoundingClientRect().top < 0) return { x: r.left + 40, y };
    }
    return null;
  });
  if (!gap) throw new Error('no gap above the line');
  await page.mouse.move(gap.x, gap.y);
  await settled(page);
  const was = await topOf(line);
  await resize(page, 1440);
  expect(Math.abs((await topOf(line)) - was), 'the narrower window moved it').toBeLessThanOrEqual(FEW_LINES);
});

test('#2211 with a width of their own, the line the person reads holds still as they widen the panel after resizing the window', async ({ page }) => {
  const { line } = await midReview(page, 'Reading, chosen width', 1920);
  const handle = page.locator('.rp-handle');
  await handle.focus();
  await page.keyboard.press('ArrowRight');
  const scroll = async () => {
    await page.locator('.sp-body').evaluate((b) => {
      b.scrollTop += 20;
    });
    await settled(page);
  };
  await scroll();
  // The panel keeps its size and moves across the window.
  await resize(page, 1500);
  await scroll();
  const was = await topOf(line);
  await handle.focus();
  await page.keyboard.press('Home');
  await settled(page);
  expect(Math.abs((await topOf(line)) - was), 'the narrower panel moved it').toBeLessThanOrEqual(FEW_LINES);
});
