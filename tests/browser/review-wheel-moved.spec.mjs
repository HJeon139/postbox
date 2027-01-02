// A revision of a review with something after it moves it to the end of the conversation (#92), and the person
// reading it goes with it, at the same line; the one after it stays where it is for a person reading that (#2243,
// designs/review-experience.md, “Revisions don’t move the person”).

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { draftAt, roundsRoom } from './review-rounds.mjs';
import {
  arrowUp,
  drag,
  expectMovedBy,
  lineAbove,
  linesOf,
  movesSince,
  openScrolled,
  pointAt,
  reply,
  SHARED,
  sizesWithoutMoving,
  underMouse,
  wheel,
} from './review-wheel.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-wheel-moved');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);
test.use({ hasTouch: true });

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
  await reply(r, Number.POSITIVE_INFINITY, MORE);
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

for (const [where, view] of SHARED) {
  test(`${where}, in ${view}, a review a revision moves to the end keeps the person at the line they read`, async ({ page }) => {
    const r = await openScrolled(page, room, `Moved, ${where}, ${view}`, where, view, { drawn: true, followed: true });
    await upFromTheEnd(page);
    const at = await pointAt(page, r.block);
    // What’s under the mouse, a comment or a thread’s line too: with two threads on a line, the draft’s lines above move
    // up by the first one’s reply and those below move down by the other’s, and neither is what’s read.
    const read = await underMouse(page, r.block);
    const top = () => read.evaluate((n) => n.getBoundingClientRect().top);
    const was = await top();
    const diagram = r.block.getByTitle('Diagram');
    const frame = await diagram.elementHandle();
    let loads = 0;
    page.on('request', (q) => {
      if (q.url().includes('/sandbox/mermaid')) loads++;
    });
    await replied(page, r);
    expect(Math.abs((await top()) - was), 'what’s under the mouse stays').toBeLessThan(2);
    expect(await diagram.evaluate((now, before) => now === before, frame), 'the diagram is the same frame').toBe(true);
    expect(loads, 'loads of Mermaid').toBe(0);
    // However they scroll on, the review still holds the place as a figure sizes: beside a message the browser hasn’t
    // drawn yet, the conversation holds nothing itself (view-hold.mjs).
    await wheel(page, r.block, -200);
    await r.block.locator('.rv-full-btn').evaluate((/** @type {HTMLElement} */ b) => b.focus({ preventScroll: true }));
    await arrowUp(page);
    await drag(page, at, 60);
    await sizesWithoutMoving(page, r.block);
  });
}

for (const [where, view] of SHARED.slice(0, 1)) {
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
    expect(await reply(r, above, MORE), `threads above line ${above}`).toBeGreaterThan(0);
    const shown = r.block.getByText('Noted, thanks.');
    while (turns < 40 && (await shown.count()) === 0) await turn();
    for (let i = 0; i < 3; i++) await turn();
    await synced(page, room.app);
    await expect(shown, 'the reply').not.toHaveCount(0);
    await settled(page);
    expectMovedBy(await movesSince(r.block, was), 20 * turns, 20 * turns, `${turns} turns`);
  });
}

// The browser hears a turn before it hears of new sizes. A diagram isn’t drawn anew but moved into its block drawn anew,
// so what’s held there was on the page throughout, and its block went to the end around it.
for (const [does, followed] of /** @type {const} */ ([
  ['moves to the end', true],
  ['is drawn anew where it is', false],
]))
  test(`with the mouse on its diagram, a turn of the wheel in the frame a review ${does} leaves what’s read where the turn put it`, async ({ page }) => {
    const r = await openScrolled(page, room, `On the diagram, ${does}`, 'in the conversation', 'Preview', { drawn: true, followed });
    const diagram = r.block.getByTitle('Diagram');
    await diagram.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 300));
    await settled(page);
    const at = await /** @type {any} */ (await diagram.boundingBox());
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await settled(page);
    const frame = await diagram.elementHandle();
    const top = () => /** @type {any} */ (frame).evaluate((/** @type {Element} */ n) => n.getBoundingClientRect().top);
    const was = await top();
    // The turn, once the review is on the page anew and before the next frame.
    await page.evaluate((id) => {
      const block = () => document.querySelector(`[data-block-item="${id}"]`);
      const old = block();
      const seen = new MutationObserver(() => {
        if (!block() || block() === old) return;
        seen.disconnect();
        scrollBy(0, -20);
      });
      seen.observe(/** @type {Node} */ (document.querySelector('.transcript')), { childList: true, subtree: true });
    }, r.itemOf().id);
    await replied(page, r);
    expect(Math.abs((await top()) - was - 20), 'how far the diagram is from where the turn put it, in px').toBeLessThan(2);
  });

for (const [where, view] of SHARED.slice(0, 1))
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

test('in a topic thread, a review whose end still shows doesn’t take the person along when it moves from above the one they read', async ({ page }) => {
  const r = await openScrolled(page, room, 'Its end shows, in a topic thread', 'in a topic thread', 'Lines', { drawn: true, followed: true });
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

test('a review that moves to the end takes the person along while they type at its foot, though what’s at the middle is the one after it', async ({ page }) => {
  const r = await openScrolled(page, room, 'Types at its foot', 'in the conversation', 'Lines', { followed: true });
  await r.block.locator('.g-mark[data-line]').last().click();
  const box = r.block.locator('textarea[data-new-comment]');
  await page.keyboard.type('Half a ');
  await page.mouse.move(5, 5);
  await box.evaluate((n) => window.scrollBy(0, n.getBoundingClientRect().top - 120));
  await settled(page);
  await replied(page, r);
  await expect(box).toBeInViewport({ ratio: 1 });
  await page.keyboard.type('thought');
  await expect(box).toHaveValue('Half a thought');
});

test('a review that moves to the end with the person near its end keeps what they read in sight, as near as there is room', async ({ page }) => {
  const r = await openScrolled(page, room, 'Reads near its end', 'in the conversation', 'Lines', { followed: true });
  const line = r.block.locator('.rv-line > .tx', { hasText: 'Paragraph 58 ' });
  await line.evaluate((n) => window.scrollBy(0, n.getBoundingClientRect().top - 300));
  await settled(page);
  await line.hover();
  await settled(page);
  await replied(page, r);
  await expect(line).toBeInViewport();
  const top = await line.evaluate((n) => n.getBoundingClientRect().top);
  const below = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY);
  expect(Math.abs(top - 300) < 2 || below < 2, 'where it was, or at the page’s end').toBe(true);
});

/** Another message from the author, after everything else. @param {any} r @param {string} title @param {string} [content] */
async function post(r, title, content = title) {
  const block = { id: `${title}-${r.blockId}`, type: 'review', version: 1, title: `${title}.md`, fallback: title, format: 'markdown', content };
  const said = await r.tools('author').show_block({ block });
  expect(said.ok, said.message).toBe(true);
}

for (const [then, view] of /** @type {const} */ ([
  ['once, with more after it,', 'Lines'],
  ['twice', 'Preview'],
]))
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
    expect(await reply(r, above, MORE), `threads above line ${above}`).toBeGreaterThan(0);
    await turn(6);
    await post(r, 'later');
    await turn(6);
    if (then === 'twice') {
      // The last again, but with a place of its own to leave behind from each move.
      await reply(r, above, 'And another.');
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

test('a review that moved while it was full screen closes where it was, with focus on its button, in a long conversation', async ({ page }) => {
  // The review starts past the middle of the view, so the message above it is what the conversation would hold, and the
  // one after it, thousands of pixels tall, now goes between the two.
  const r = await room.open(page, 'Closed, long', { revisions: 1 });
  seedBigRoom(room.app.store, r.thread.id, { count: 100 });
  await r.round();
  await post(r, 'after', draftAt(1));
  await page.goto('about:blank');
  await page.goto(`${room.app.origin}/#/t/${r.thread.id}`);
  await synced(page, room.app);
  await settled(page);
  const item = r.block.locator('xpath=ancestor-or-self::*[@data-key][1]');
  const top = async () => (await item.boundingBox())?.y ?? Number.NaN;
  await expect(async () => {
    await item.evaluate((el) => scrollBy(0, el.getBoundingClientRect().top - 500));
    await settled(page);
    expect(Math.abs((await top()) - 500), 'past the middle of the view').toBeLessThan(2);
  }).toPass();
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.mouse.wheel(0, 1500);
  await settled(page);
  await r.revise();
  await synced(page, room.app);
  await settled(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.rv-full')).toHaveCount(0);
  await settled(page);
  await expectLast(page, r);
  expect(Math.abs((await top()) - 500), 'the review is where it was').toBeLessThan(3);
  await expect(r.block.getByRole('button', { name: 'Full screen', exact: true })).toBeFocused();
});
