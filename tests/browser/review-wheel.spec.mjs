// The person’s own scroll in a review is never held back or replayed by an agent’s update (designs/review-experience.md,
// “Revisions don’t move the person”; #2243): a wheel turn over the review scrolls at once, by its own amount, and an
// agent’s reply that lands after it keeps the place the person scrolled to. The place is what’s
// under the mouse (designs/architecture/reading-place.md, “The rule”), not the block’s top: a reply grows the threads
// above the view, which moves the block’s top but not that line.
// review-wheel-race.spec.mjs has the reply landing while the person is still scrolling.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';
import {
  browserScroll,
  expectMovedBy,
  linesOf,
  movesSince,
  openScrolled,
  reply,
  SHARED,
  scrolled,
  scrollOf,
  sizesWithoutMoving,
  underMouse,
  wheel,
} from './review-wheel.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-wheel');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

for (const [where, view] of SHARED)
  test(`${where}, in ${view}, a long wheel turn over the review moves the view at once, and an agent’s reply after it keeps that place`, async ({ page }) => {
    // The diagram hasn’t been drawn: a long first turn brings it near, and it sizes above the view as the turn
    // lands, which the review holds the place through.
    const r = await openScrolled(page, room, `Wheel, ${where}, ${view}`, where, view);
    await wheel(page, r.block, -1200);
    const { height } = await scrollOf(r.block);
    const read = await underMouse(page, r.block);
    const topOf = () => read.evaluate((n) => n.getBoundingClientRect().top);
    const was = await topOf();
    await reply(r);
    await synced(page, room.app);
    await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
    await settled(page);
    expect((await scrollOf(r.block)).height, 'the reply grew the draft’s threads').toBeGreaterThan(height);
    expect.soft(Math.abs((await topOf()) - was), 'what the person reads stays where it was').toBeLessThan(2);
    // The next wheel turn moves the view by its own amount: nothing of the first is replayed.
    await wheel(page, r.block, -200);
  });

for (const [where, view] of SHARED)
  test(`${where}, in ${view}, a figure above the view that keeps growing while the person turns the wheel takes nothing from the turns`, async ({ page }) => {
    // The growth and the scroll land in the same frames, so whatever puts the growth back must do it once, and not
    // take it for the scroll.
    const r = await openScrolled(page, room, `Growing, ${where}, ${view}`, where, view, { drawn: true });
    await reply(r);
    await synced(page, room.app);
    await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
    await settled(page);
    const was = await linesOf(r.block);
    const scrolledUp = await browserScroll(r.block);
    await r.block.evaluate((b, top) => {
      const figure = [...b.querySelectorAll('iframe, img')].find((f) => f.getBoundingClientRect().bottom < top - 300);
      if (!(figure instanceof HTMLElement)) throw new Error('no figure above the view');
      let left = 20;
      const grow = () => {
        figure.style.height = `${figure.getBoundingClientRect().height + 30}px`;
        if (--left) requestAnimationFrame(grow);
      };
      addEventListener('wheel', () => requestAnimationFrame(grow), { once: true, passive: true });
    }, was.top);
    for (let i = 0; i < 6; i++) {
      await page.mouse.wheel(0, -40);
      await page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));
    }
    await scrolled(page, r.block);
    const by = await scrolledUp();
    expect(by, 'six 40 px turns scroll').toBeGreaterThan(200);
    expectMovedBy(await movesSince(r.block, was), by, by, 'what the browser scrolled');
  });

test('in Lines, earlier messages joining the page above a held review aren’t taken for the person’s scroll', async ({ page }) => {
  // The conversation puts earlier messages on the page above, and scrolls by their height so nothing moves. Counted as
  // the person’s, that scroll would move the view by as much when the review next sizes. It keeps them a long way
  // ahead of the view, so the step is made here, as window.mjs’s growUp makes it, in the middle of a wheel turn’s.
  const r = await openScrolled(page, room, 'Earlier messages, Lines', 'in the conversation', 'Lines');
  const was = await linesOf(r.block);
  await page.mouse.wheel(0, -50);
  await r.block.evaluate(async (b) => {
    const { carryView } = await import(String('/app/js/view-jump.mjs'));
    const above = document.createElement('div');
    above.style.cssText = 'height: 1500px; flex: none';
    const item = b.closest('.transcript > [data-key]');
    item?.before(above);
    carryView(b.closest('.transcript'), 1500 + Number.parseFloat(getComputedStyle(/** @type {Element} */ (b.closest('.transcript'))).rowGap));
  });
  await page.mouse.wheel(0, -50);
  await settled(page);
  expectMovedBy(await movesSince(r.block, was), 100, 100, 'two 50 px turns');
  await sizesWithoutMoving(page, r.block);
});

for (const [where, view] of SHARED.slice(0, 1))
  test(`${where}, in ${view}, following the end, an agent’s reply keeps the end in view, and takes nothing from the next wheel turn`, async ({ page }) => {
    // Following the end, the conversation keeps its end in view as the reply grows the threads above: that wins over
    // the review’s place, which isn’t put back, so nothing of the person’s next turn is taken back.
    const r = await openScrolled(page, room, `Following, ${where}, ${view}`, where, view);
    const transcript = page.locator('.transcript', { has: r.block });
    // Not by the wheel: what’s left of a turn past the end goes on in the browser, and would take from the next one.
    await transcript.evaluate((el) => {
      const box = el.closest('.sp-body') ?? document.scrollingElement;
      if (box) box.scrollTop = box.scrollHeight;
    });
    await settled(page);
    await expect(transcript).toHaveAttribute('data-view-mode', 'following');
    await reply(r);
    await synced(page, room.app);
    await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
    await settled(page);
    await expect(transcript, 'still following the end').toHaveAttribute('data-view-mode', 'following');
    await wheel(page, r.block, -200);
  });

test('full screen, in Preview, an agent’s reply doesn’t flash what’s behind the review', async ({ page }) => {
  // Opened, it fades in. Drawn anew for each reply, the fade would show the conversation behind it every time.
  await page.addInitScript(() => {
    const w = /** @type {any} */ (window);
    w.fades = 0;
    addEventListener('animationstart', (e) => e.target instanceof Element && e.target.matches('.rv-full') && w.fades++);
  });
  const fades = () => page.evaluate(() => /** @type {any} */ (window).fades);
  const r = await openScrolled(page, room, 'Flash, Preview', 'full screen', 'Preview');
  const opened = await fades();
  expect(opened, 'it fades in as it opens').toBe(1);
  await reply(r);
  await synced(page, room.app);
  await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
  await settled(page);
  expect(await fades(), 'and not as it’s drawn again').toBe(opened);
});

for (const [where, view] of SHARED.slice(1, 2))
  test(`${where}, in ${view}, a diagram the agent didn’t change stays drawn through a reply`, async ({ page }) => {
    // Drawn anew, its frame loads Mermaid again, and the diagram goes blank for as long each time.
    const r = await openScrolled(page, room, `Diagram kept, ${where}, ${view}`, where, view, { drawn: true });
    const diagram = r.block.getByTitle('Diagram');
    const frame = await diagram.elementHandle();
    let loads = 0;
    page.on('request', (q) => {
      if (q.url().includes('/sandbox/mermaid')) loads++;
    });
    await reply(r);
    await synced(page, room.app);
    await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
    await diagram.scrollIntoViewIfNeeded();
    await settled(page);
    expect(await diagram.evaluate((now, before) => now === before, frame), 'the same frame').toBe(true);
    expect(loads, 'loads of Mermaid').toBe(0);
    // Its button still works, in the block drawn anew.
    const shown = r.block.locator('.diagram').getByRole('button', { name: 'Show source' });
    await shown.click();
    await expect(r.block.locator('.diagram pre')).toBeVisible();
  });

test('after a change of theme, a diagram is in the page’s theme, and stays drawn through the next reply', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  const r = await openScrolled(page, room, 'Theme changes', 'in the conversation', 'Preview', { drawn: true });
  const diagram = r.block.getByTitle('Diagram');
  await expect(diagram).toHaveAttribute('src', /theme=light/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(diagram).toHaveAttribute('src', /theme=dark/);
  const frame = await diagram.elementHandle();
  await reply(r);
  await synced(page, room.app);
  await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
  await expect(diagram).toHaveAttribute('src', /theme=dark/);
  expect(await diagram.evaluate((now, before) => now === before, frame), 'the same frame').toBe(true);
});

test('full screen, in Preview, the words comments quote stay highlighted through a reply', async ({ page }) => {
  const r = await openScrolled(page, room, 'Highlights', 'full screen', 'Preview');
  const marked = () =>
    r.block.evaluate((b) =>
      [...(CSS.highlights.get('rv-quote') ?? [])]
        .filter((q) => b.contains(q.startContainer))
        .map(String)
        .sort(),
    );
  const before = await marked();
  expect(before.length, 'comments on quotes').toBeGreaterThan(3);
  expect(
    before.every((q) => /^[a-z]+\d+$/.test(q)),
    `the quoted words: ${before.join(', ')}`,
  ).toBe(true);
  await reply(r);
  await synced(page, room.app);
  await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
  await expect.poll(marked).toEqual(before);
});

test('full screen, what the person has in hand stays theirs through a reply: the comment they’re writing, and every control', async ({ page }) => {
  const r = await openScrolled(page, room, 'In hand', 'full screen', 'Lines');
  // A line in sight, and half a comment on it, with the caret in the middle.
  const line = await r.block.evaluate((b) => {
    const el = [...b.querySelectorAll('.rv-doc .g-mark[data-line]')].find((e) => e.getBoundingClientRect().top > 300);
    return /** @type {HTMLElement | undefined} */ (el)?.dataset.line;
  });
  await r.block.locator(`.g-mark[data-line="${line}"]`).click();
  const box = r.block.locator('textarea[data-new-comment]');
  await box.pressSequentially('Half a thought');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowLeft');
  await settled(page);
  const at = (await box.boundingBox())?.y ?? Number.NaN;
  await reply(r);
  await synced(page, room.app);
  await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
  await settled(page);
  await expect(box, 'it has its focus').toBeFocused();
  await page.keyboard.type('!');
  await expect(box, 'and its text and caret').toHaveValue('Half a tho!ught');
  expect(Math.abs(((await box.boundingBox())?.y ?? Number.NaN) - at), 'where it was on the screen').toBeLessThan(2);
  await page.keyboard.press('Control+Enter');
  await expect(r.block.getByText('Half a tho!ught'), 'it’s a draft comment').toBeVisible();
  await viewRadio(r.block, 'Preview').click();
  await expect(viewRadio(r.block, 'Preview')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.rv-full'), 'still full screen').toHaveCount(1);
  // A key pressed before the next frame would scroll the conversation behind, so focus is back by the time the page is
  // done drawing, not a frame later.
  await page.evaluate(() => {
    const box = /** @type {Element} */ (document.querySelector('.rv-full'));
    const seen = new MutationObserver(() => {
      /** @type {any} */ (window).focusedAtOnce = box.contains(document.activeElement);
      seen.disconnect();
    });
    seen.observe(box, { childList: true });
  });
  await reply(r);
  await synced(page, room.app);
  await settled(page);
  expect(await page.evaluate(() => /** @type {any} */ (window).focusedAtOnce), 'focus is back at once').toBe(true);
  await r.block.getByRole('button', { name: 'Exit full screen', exact: true }).click();
  await expect(page.locator('.rv-full')).toHaveCount(0);
  await expect(r.block.getByRole('button', { name: 'Full screen', exact: true }), 'focus is back on its button').toBeFocused();
  await expect(r.block.getByText('Half a tho!ught'), 'with the draft comment').toBeVisible();
});
