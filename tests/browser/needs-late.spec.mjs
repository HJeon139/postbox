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
  // By the keyboard alone, with no press of the pointer: the keys are what says you went on.
  const input = page.locator('#composer-input');
  await input.focus();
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
  await expect(card.locator('.chip.on'), 'and pick no option of the card').toHaveCount(0);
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

test('#2100 a jump that lands after you went on typing in an agent’s app leaves the keyboard in its frame', async ({ page }) => {
  // A key or a press inside a frame never reaches the page’s own listeners: the page hears only that focus left it.
  const { other, need } = await f.cardInAThread(f.handle('frame'));
  await f.open(page, other);
  await page.evaluate(() => {
    const frame = document.createElement('iframe');
    frame.id = 'an-app';
    // As an agent’s app runs: scripts on, in a frame of its own.
    frame.sandbox.add('allow-scripts');
    frame.srcdoc = '<input aria-label="In the app">';
    frame.style.cssText = 'position:fixed;top:120px;left:320px;width:240px;height:60px;z-index:9';
    document.body.append(frame);
  });
  const loads = await heldLoads(page);
  await page.locator('#next-needs').click();
  await expect.poll(loads.asked, { message: 'the card’s room is asked for, and held' }).toBeGreaterThan(0);
  const input = page.frameLocator('#an-app').getByLabel('In the app');
  await input.click();
  await input.pressSequentially('still working');
  loads.letGo();
  await expect.poll(() => onScreen(page, need.itemId), { message: 'the card on screen', timeout: 15_000 }).toBe(true);
  await expect(page.locator(`[data-key="${need.itemId}"]`), 'outlined, so you see where it is').toHaveClass(/arrived/);
  expect(await page.evaluate(() => document.activeElement?.id), 'the keyboard is still in the app').toBe('an-app');
});

test('#2100 a jump given up for another room doesn’t land when its thread is opened later by its own address', async ({ page }) => {
  const { other, need } = await f.cardInAThread(f.handle('later'));
  const third = f.app.rt.createThread({ projectId: 'pr_far', title: 'A third room', personaIds: [] });
  await f.written();
  await f.open(page, other);
  const loads = await heldLoads(page);
  await page.locator('#next-needs').click();
  await expect.poll(loads.asked).toBeGreaterThan(0);
  // The card’s thread by its own address: the jump’s, without the message it named.
  const jump = new URL(page.url()).hash;
  expect(jump, 'the jump’s address names the card').toContain(`m=${need.itemId}`);
  const plain = jump.replace(/[?&]m=[^&]*/, '');
  await page.evaluate((id) => (location.hash = `#/t/${id}`), third.id);
  loads.letGo();
  await synced(page, f.app);
  await expect(page.locator('#composer-input')).toBeVisible();
  // Now to the thread, as a link to it would go: it opens at its end, and the jump given up before stays given up.
  await page.evaluate((hash) => (location.hash = hash), plain);
  const last = f.app.store.items(need.threadId).at(-1).id;
  await expect(page.locator(`[data-key="${last}"]`), 'the thread opens at its end').toBeVisible();
  await synced(page, f.app);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
  expect(await onScreen(page, need.itemId), 'the card isn’t brought up').toBe(false);
  await expect(page.locator('.arrived'), 'nothing is outlined').toHaveCount(0);
  expect(await page.evaluate(() => !!document.activeElement?.closest('.block')), 'and the keyboard is in no card').toBe(false);
});
