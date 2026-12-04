// A jump to what needs you that lands late, or is given up (#2100’s review). While a jump to a card in another room
// waits on a slow load, the page still shows the room you were in, and you go on working there. When the load ends, the
// jump shows the card and leaves the keyboard where it is; and it waits on nothing each frame while it waits. Each
// load is held behind a latch.

import { expect, test } from '@playwright/test';
import { farRooms, heldLoads, notHere, onScreen } from './needs-far-fixture.mjs';
import { synced } from './postbox.mjs';

const f = farRooms(test, 'needs-late');

test('#2100 a jump that lands after you went on typing shows the card and leaves the keyboard alone', async ({ page }) => {
  const { other, need } = await f.cardInAThread(f.handle('late'));
  await f.open(page, other);
  const loads = await heldLoads(page);
  await page.locator('#next-needs').click();
  await expect.poll(loads.asked, { message: 'the card’s room is asked for, and held' }).toBeGreaterThan(0);
  // The page still shows the room you were in: you go on writing there.
  const input = page.locator('#composer-input');
  await input.click();
  await input.pressSequentially('still writing');
  loads.letGo();
  await expect.poll(() => onScreen(page, need.itemId), { message: 'the card on screen', timeout: 15_000 }).toBe(true);
  const card = page.locator(`[data-key="${need.itemId}"]`);
  await expect(card, 'outlined, so you see where it is').toHaveClass(/arrived/);
  expect(await card.evaluate((n) => n.contains(document.activeElement)), 'the keyboard isn’t in the card').toBe(false);
  // The next keys answer nothing.
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await synced(page, f.app);
  expect(f.app.store.items(need.threadId).find((it) => it.id === need.itemId)?.answered ?? false, 'the card is still open').toBe(false);
});

test('#2100 a jump that waits on a load runs no frame loop, however often it’s pressed, and ends when you go elsewhere', async ({ page }) => {
  // Each frame callback the jump’s own modules ask for, counted in the page from before it loads.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.jumpFrames = 0;
    const raf = requestAnimationFrame;
    window.requestAnimationFrame = (fn) => {
      if (/needs-nav\.mjs|open-threads\.mjs/.test(new Error().stack ?? '')) w.jumpFrames++;
      return raf(fn);
    };
  });
  const { other, need } = await f.cardInAThread(f.handle('loop'));
  const third = f.app.rt.createThread({ projectId: 'pr_far', title: 'A third room', personaIds: [] });
  await f.written();
  await f.open(page, other);
  const loads = await heldLoads(page);
  /** How many of the jump’s frame callbacks were asked for over the next 30 frames. */
  const framesIn30 = () =>
    page.evaluate(async () => {
      const w = /** @type {any} */ (window);
      const before = w.jumpFrames;
      // The test’s own frames aren’t counted: the count is of calls made from the jump’s modules.
      for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
      return w.jumpFrames - before;
    });
  await page.locator('#next-needs').click();
  await expect.poll(loads.asked).toBeGreaterThan(0);
  expect(await framesIn30(), 'frames asked for while one jump waits on its load').toBe(0);
  for (let i = 0; i < 5; i++) await page.locator('#next-needs').click();
  expect(await framesIn30(), 'and after five more presses').toBe(0);
  // Elsewhere, then the load arrives: nothing lands, nothing is said, and nothing goes on running.
  await page.evaluate((id) => (location.hash = `#/t/${id}`), third.id);
  loads.letGo();
  await synced(page, f.app);
  await expect(page.locator('#composer-input')).toBeVisible();
  expect(await framesIn30(), 'frames asked for once you’re elsewhere').toBe(0);
  expect(await onScreen(page, need.itemId), 'the card isn’t brought up').toBe(false);
  await expect(notHere(page)).toHaveCount(0);
  expect(new URL(page.url()).hash, 'you stay where you went').toBe(`#/t/${third.id}`);
});
