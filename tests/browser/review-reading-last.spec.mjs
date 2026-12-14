// What a person did last says where they are in a review (#2217, designs/architecture/reading-place.md, “The rule”): a
// key leaves them at the control its focus shows on, until they move the mouse onto what they read, or scroll.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, frames, settled } from './postbox.mjs';
import { away, drawnNow, openReading, pointOn, replyIn, scrollTo, staysThrough, toMiddle } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @typedef {import('./review-reading.mjs').Place} Place */
/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-reading-last');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

for (const where of /** @type {Place[]} */ (['in the conversation', 'in a topic thread', 'full screen'])) {
  for (const [how, key] of [
    ['added', 'Control+Enter'],
    ['cancelled', 'Escape'],
  ])
    test(`${where}, a reply ${how} by key and the mouse moved onto a comment above it: that comment stays as replies land, and at the next key, Reply does`, async ({
      page,
    }) => {
      const r = await openReading(page, room, `Reply ${how}, ${where}`, where, 'Preview', { replies: 6 });
      const reply = r.block.locator(`[data-reply="${r.long}"]`);
      await scrollTo(r.said(3), 300);
      await reply.click();
      await page.keyboard.type('Why so?');
      await page.keyboard.press(key);
      await drawnNow(page, room);
      await expect(reply).toBeFocused();
      expect(await reply.evaluate((n) => n.matches(':focus-visible')), 'its focus shows').toBe(true);
      const inThread = (/** @type {any} */ t) => t.id === r.long;
      await pointOn(r.said(4));
      await staysThrough(room, r.said(4), 'the comment under the mouse', () => replyIn(r, inThread));
      await away(page);
      await scrollTo(reply, 600);
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(reply).toBeFocused();
      await settled(page);
      await frames(page);
      await staysThrough(room, reply, 'Reply, after a key', () => replyIn(r, inThread));
    });

  test(`${where}, the wheel turned with the keyboard’s focus still in sight: what’s read holds, not the button`, async ({ page }) => {
    const r = await openReading(page, room, `Wheel after a key, ${where}`, where, 'Preview', { replies: 6 });
    const reply = r.block.locator(`[data-reply="${r.long}"]`);
    await scrollTo(r.said(3), 300);
    await pointOn(r.said(3));
    await reply.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(reply).toBeFocused();
    await page.mouse.wheel(0, 20);
    await settled(page);
    await frames(page);
    await staysThrough(room, r.said(3), 'the comment under the mouse', () => replyIn(r, (t) => t.id === r.long));
  });
}

for (const where of /** @type {Place[]} */ (['in the conversation', 'full screen']))
  test(`${where}, a thread pressed by key with its line out of sight above holds nothing there: what’s read stays as replies land between`, async ({
    page,
  }) => {
    const r = await openReading(page, room, `Pressed out of sight, ${where}`, where, 'Lines');
    const line = r.block.locator(`[data-part="thread:${r.long}"]`);
    await toMiddle(r.said(20));
    await line.evaluate((n) => n.focus({ preventScroll: true }));
    await frames(page);
    await page.keyboard.press('Enter');
    await expect(line).toHaveAttribute('aria-expanded', 'false');
    await settled(page);
    await frames(page);
    expect(await line.evaluate((n) => n.getBoundingClientRect().bottom), 'out of sight').toBeLessThan(0);
    // The last comment in sight, with threads between it and that line.
    const id = await r.block.evaluate((b) => {
      const seen = [...b.querySelectorAll('[data-said]')].filter(
        (n) => n.getBoundingClientRect().top > 300 && n.getBoundingClientRect().bottom < innerHeight - 150,
      );
      return /** @type {HTMLElement | undefined} */ (seen.at(-1))?.dataset.said ?? '';
    });
    const read = r.block.locator(`[data-said="${id}"]`);
    const { line: at } = r.itemOf().block.threads.find((/** @type {any} */ t) => id.startsWith(`${t.id}:`));
    await pointOn(read);
    await staysThrough(room, read, 'the comment under the mouse', () => replyIn(r, (t) => t.line > r.line && t.line < at));
  });

test('full screen, the same with the mouse away: what’s at the middle stays', async ({ page }) => {
  const r = await openReading(page, room, 'Pressed out of sight, mouse away', 'full screen', 'Lines');
  const line = r.block.locator(`[data-part="thread:${r.long}"]`);
  await toMiddle(r.said(20));
  await line.evaluate((n) => n.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  await expect(line).toHaveAttribute('aria-expanded', 'false');
  await settled(page);
  await frames(page);
  const id = await r.block.evaluate((b) => {
    const away = (/** @type {Element} */ n) => Math.abs(n.getBoundingClientRect().top - innerHeight / 2);
    const said = [...b.querySelectorAll('[data-said]')].reduce((best, n) => (away(n) < away(best) ? n : best));
    return /** @type {HTMLElement} */ (said).dataset.said ?? '';
  });
  const read = r.block.locator(`[data-said="${id}"]`);
  const { line: at } = r.itemOf().block.threads.find((/** @type {any} */ t) => id.startsWith(`${t.id}:`));
  await staysThrough(room, read, 'the comment at the middle', () => replyIn(r, (t) => t.line > r.line && t.line < at));
});

test('the scrollbar dragged with the keyboard’s focus still in sight: what’s at the middle holds, not the button', async ({ page }) => {
  const r = await openReading(page, room, 'Scrollbar after a key', 'in the conversation', 'Preview', { replies: 6 });
  const reply = r.block.locator(`[data-reply="${r.long}"]`);
  await toMiddle(r.said(4));
  await reply.focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(reply).toBeFocused();
  // A headless browser draws no scrollbar: the press it gets on one, and its scroll.
  await page.evaluate(() => {
    document.documentElement.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'mouse', clientX: innerWidth - 2, clientY: 300 }));
    document.documentElement.scrollTop += 10;
    document.documentElement.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerType: 'mouse', clientX: innerWidth - 2, clientY: 310 }));
  });
  await settled(page);
  await frames(page);
  await staysThrough(room, r.said(4), 'the comment at the middle', () => replyIn(r, (t) => t.id === r.long));
});

test('a short last comment whose foot is at the middle of the view stays as replies land, not the buttons under it', async ({ page }) => {
  const r = await openReading(page, room, 'Short last comment', 'in a topic thread at 375 px', 'Lines', { replies: 0 });
  const comment = r.said(0);
  await toMiddle(comment);
  // Its space under the words, at the middle.
  const { top, height } = await comment.evaluate((n) => n.getBoundingClientRect());
  await scrollTo(comment, top - height / 2 + 4);
  await staysThrough(room, comment, 'the comment', () => replyIn(r, (t) => t.id === r.long));
});
