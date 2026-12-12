// A revision of a review with something after it moves it to the end of the conversation (#92), and the person
// reading it goes with it, at the same line; the one after it stays where it is for a person reading that (#2243,
// designs/review-experience.md, “Revisions don’t move the person”).

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { expectMovedBy, lineAbove, linesOf, movesSince, openScrolled, PLACES, pointAt, reply, sizesWithoutMoving, wheel } from './review-wheel.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-wheel-moved');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** The review is the last on the page. @param {import('@playwright/test').Page} page @param {any} r */
const expectLast = (page, r) =>
  expect(page.locator('.transcript', { has: r.block }).locator('[data-block-item]').last(), 'the review is the last').toHaveAttribute(
    'data-block-item',
    r.itemOf().id,
  );

/** What a revision adds after the draft’s last paragraph, so every line the person reads keeps its number. */
const MORE = 'One more thing to decide.';
/** The author replies and revises, and the review moves past the one after it. @param {import('@playwright/test').Page} page @param {any} r */
async function replied(page, r) {
  reply(r, Number.POSITIVE_INFINITY, MORE);
  await synced(page, room.app);
  await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
  // Full screen, it moves once it closes.
  if (!(await r.block.locator('.rv-full').count())) await expectLast(page, r);
  await settled(page);
}

/**
 * Up from the last of the draft: the last item on the page, the review has nothing below it to keep a line near its end
 * where it was. @param {import('@playwright/test').Page} page
 */
async function upFromTheEnd(page) {
  await page.mouse.wheel(0, -1000);
  await settled(page);
}

for (const where of PLACES)
  for (const view of ['Lines', 'Preview']) {
    test(`${where}, in ${view}, a review a revision moves to the end keeps the person at the line they read`, async ({ page }) => {
      const r = await openScrolled(page, room, `Moved, ${where}, ${view}`, where, view, { drawn: true, followed: true });
      await upFromTheEnd(page);
      const was = await linesOf(r.block);
      const diagram = r.block.getByTitle('Diagram');
      const frame = await diagram.elementHandle();
      let loads = 0;
      page.on('request', (q) => {
        if (q.url().includes('/sandbox/mermaid')) loads++;
      });
      await replied(page, r);
      expectMovedBy(await movesSince(r.block, was), 0, 0, 'nothing');
      expect(await diagram.evaluate((now, before) => now === before, frame), 'the diagram is the same frame').toBe(true);
      expect(loads, 'loads of Mermaid').toBe(0);
      await wheel(page, r.block, -200);
      await sizesWithoutMoving(page, r.block);
    });

    test(`${where}, in ${view}, a review that moves to the end while the person turns the wheel keeps all of the turns`, async ({ page }) => {
      const r = await openScrolled(page, room, `Moved mid-turn, ${where}, ${view}`, where, view, { drawn: true, followed: true });
      await upFromTheEnd(page);
      const was = await linesOf(r.block);
      // Only threads above all the turns show, so what’s in sight moves by the turns alone.
      const above = await lineAbove(r.block, 1000);
      let turns = 0;
      const turn = async () => {
        await page.mouse.wheel(0, -20);
        await page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));
        turns++;
      };
      for (let i = 0; i < 3; i++) await turn();
      expect(reply(r, above, MORE), `threads above line ${above}`).toBeGreaterThan(0);
      const shown = r.block.getByText('Noted, thanks.');
      while (turns < 40 && (await shown.count()) === 0) await turn();
      for (let i = 0; i < 3; i++) await turn();
      await synced(page, room.app);
      await expect(shown, 'the reply').not.toHaveCount(0);
      await settled(page);
      expectMovedBy(await movesSince(r.block, was), 20 * turns, 20 * turns, `${turns} turns`);
    });
  }

for (const where of ['in the conversation', 'in a topic thread'])
  for (const view of ['Lines', 'Preview'])
    test(`${where}, in ${view}, a review that moves to the end leaves the person at the line they read in the one after it`, async ({ page }) => {
      const r = await openScrolled(page, room, `After, ${where}, ${view}`, where, view, { drawn: true, followed: true });
      const after = page.locator('.transcript', { has: r.block }).locator('[data-block-item]').last();
      await after.getByRole('radio', { name: view, exact: true }).click();
      await settled(page);
      await pointAt(page, after);
      await page.mouse.wheel(0, 900);
      await settled(page);
      await expect(page.locator('.transcript', { has: r.block }), 'short of the end').toHaveAttribute('data-view-mode', 'reading');
      const was = await linesOf(after);
      const other = page.locator(`[data-block-item="${await after.getAttribute('data-block-item')}"]`);
      await replied(page, r);
      expectMovedBy(await movesSince(other, was), 0, 0, 'nothing');
    });

for (const where of PLACES)
  test(`${where}, a wheel turn that starts over a diagram’s frame counts as the person’s`, async ({ page }) => {
    const r = await openScrolled(page, room, `Over a diagram, ${where}`, where, 'Preview', { drawn: true });
    const diagram = r.block.getByTitle('Diagram');
    await diagram.evaluate((f) => f.scrollIntoView({ block: 'center' }));
    await settled(page);
    const over = /** @type {{ x: number, y: number, width: number, height: number }} */ (await diagram.boundingBox());
    await page.mouse.move(over.x + over.width / 2, over.y + over.height / 2);
    const was = await linesOf(r.block);
    const above = await lineAbove(r.block, 100);
    for (let i = 0; i < 3; i++) await page.mouse.wheel(0, 50);
    expect(reply(r, above), `threads above line ${above}`).toBeGreaterThan(0);
    await synced(page, room.app);
    await expect(r.block.getByText('Noted, thanks.'), 'the reply').not.toHaveCount(0);
    await settled(page);
    expectMovedBy(await movesSince(r.block, was), -150, -150, 'three 50 px turns');
  });

for (const where of ['in the conversation', 'in a topic thread'])
  test(`${where}, a review whose end still shows doesn’t take the person along when it moves from above the one they read`, async ({ page }) => {
    const r = await openScrolled(page, room, `Its end shows, ${where}`, where, 'Lines', { drawn: true, followed: true });
    const after = page.locator('.transcript', { has: r.block }).locator('[data-block-item]').last();
    const id = await after.getAttribute('data-block-item');
    await r.block.evaluate((b) => {
      const box = b.closest('.sp-body') ?? document.scrollingElement;
      if (box) box.scrollTop += b.getBoundingClientRect().bottom - box.getBoundingClientRect().top * Number(box !== document.scrollingElement) - 200;
    });
    await settled(page);
    await pointAt(page, after);
    const other = page.locator(`[data-block-item="${id}"]`);
    const was = (await other.boundingBox())?.y ?? Number.NaN;
    await replied(page, r);
    // With little left above it, the page can end up at its top, and it can’t stay exactly where it was.
    expect(Math.abs(((await other.boundingBox())?.y ?? Number.NaN) - was), 'the review they read is still there').toBeLessThan(250);
  });

/** Another message from the author, after everything else. @param {any} r @param {string} title */
function post(r, title) {
  const block = { id: `${title}-${r.blockId}`, type: 'review', version: 1, title: `${title}.md`, fallback: title, format: 'markdown', content: title };
  const said = r.tools('author').show_block({ block });
  expect(said.ok, said.message).toBe(true);
}

for (const view of ['Lines', 'Preview'])
  for (const then of ['once', 'once, with more after it,', 'twice'])
    test(`full screen, in ${view}, a review that moves ${then} while it’s scrolled keeps all of the turns`, async ({ page }) => {
      const r = await openScrolled(page, room, `Moved ${then} ${view}`, 'full screen', view, { drawn: true, followed: true });
      await upFromTheEnd(page);
      const was = await linesOf(r.block);
      const above = await lineAbove(r.block, 1000);
      let turns = 0;
      const turn = async (/** @type {number} */ n) => {
        for (let i = 0; i < n; i++, turns++) {
          await page.mouse.wheel(0, -20);
          await page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));
        }
      };
      await turn(3);
      expect(reply(r, above, MORE), `threads above line ${above}`).toBeGreaterThan(0);
      await turn(6);
      if (then !== 'once') post(r, 'later');
      await turn(6);
      if (then === 'twice') {
        // The last again, but with a place of its own to leave behind from each move.
        reply(r, above, 'And another.');
        await turn(6);
      }
      await synced(page, room.app);
      await expect(r.block.getByText('Noted, thanks.'), 'the reply').not.toHaveCount(0);
      await settled(page);
      expectMovedBy(await movesSince(r.block, was), 20 * turns, 20 * turns, `${turns} turns`);
      // Closed, the conversation behind it catches up: each item on the page once, in order, and the review where they left it.
      const behind = (await r.block.boundingBox())?.y ?? Number.NaN;
      await page.keyboard.press('Escape');
      await expect(page.locator('.rv-full')).toHaveCount(0);
      await settled(page);
      expect(Math.abs(((await r.block.boundingBox())?.y ?? Number.NaN) - behind), 'the review is where it was behind the box').toBeLessThan(2);
      const shown = await page.locator('#main > [data-key]').evaluateAll((els) => els.map((el) => /** @type {HTMLElement} */ (el).dataset.key));
      expect(shown).toEqual(room.app.store.items(r.thread.id).map((/** @type {any} */ i) => i.id));
    });

for (const view of ['Lines', 'Preview']) {
  test(`full screen, in ${view}, a review that moves keeps its place wherever it is in the conversation behind it`, async ({ page }) => {
    // Full screen it’s what they read, though its block behind is out of view, and focus is on neither.
    const r = await openScrolled(page, room, `Behind, ${view}`, 'full screen', view, { drawn: true, followed: true });
    await upFromTheEnd(page);
    await page.evaluate(() => {
      /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
      scrollTo(0, document.documentElement.scrollHeight);
    });
    await settled(page);
    expect((await r.block.boundingBox())?.y ?? 0, 'its block is above the window').toBeLessThan(-1000);
    expect(await r.block.evaluate((b) => b.getBoundingClientRect().bottom < innerHeight / 2), 'and not across its middle').toBe(true);
    const was = await linesOf(r.block);
    await replied(page, r);
    expectMovedBy(await movesSince(r.block, was), 0, 0, 'nothing');
  });

  test(`full screen, in ${view}, a figure above the view that sizes after the person clicks doesn’t move what they read`, async ({ page }) => {
    // A click ends the review’s hold, and the browser’s own anchoring keeps the place from then.
    const r = await openScrolled(page, room, `Clicked, ${view}`, 'full screen', view, { drawn: true });
    reply(r);
    await synced(page, room.app);
    await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
    await settled(page);
    await r.block.locator('.block-head .title').click();
    await sizesWithoutMoving(page, r.block);
  });

  test(`full screen, in ${view}, a revision that drops the end of the draft leaves the person by what’s left of it`, async ({ page }) => {
    const r = await openScrolled(page, room, `End dropped, ${view}`, 'full screen', view, { drawn: true });
    const box = r.block.locator('.rv-full');
    await box.evaluate((b) => {
      b.scrollTop = b.scrollHeight;
    });
    await settled(page);
    const text = r.itemOf().block.content;
    r.reviseTo(text.split('\n').slice(0, -9).join('\n'), text);
    await synced(page, room.app);
    await expect(r.block.locator('.stale-note'), 'the revision’s notice').toBeVisible();
    await settled(page);
    const short = await box.evaluate((b) => b.scrollHeight - b.clientHeight - b.scrollTop);
    expect(short, 'still near the end of the draft').toBeLessThan(600);
  });
}
