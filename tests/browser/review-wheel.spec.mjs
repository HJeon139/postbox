// The person’s own scroll in a review is never held back or replayed by an agent’s update (designs/review-experience.md,
// “Revisions don’t move the person”): a wheel turn over the review scrolls at once, by its own amount, and an agent’s
// reply that lands after it keeps the place the person scrolled to. The place is the source line review-place.mjs
// keeps, not the block’s top: a reply grows the threads above the view, which moves the block’s top but not that line.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-wheel');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/**
 * The author replies to every thread, the text as it is: an update of the threads alone, no revision.
 * @param {Awaited<ReturnType<typeof room.open>>} r
 */
function reply(r) {
  const b = r.itemOf().block;
  const threads = (b.threads ?? []).map((t) => ({ ...t, comments: [...t.comments, { author: '@author', text: 'Noted, thanks.' }] }));
  const { id, type, version, title, fallback, format, content } = b;
  const said = r.tools('author').update_block({ block: { id, type, version, title, fallback, format, content, threads } });
  expect(said.ok, said.message).toBe(true);
}

/** A review’s parts that start on a source line, as review-place.mjs finds them: Preview’s runs of text, Lines’ line marks. */
const LINES = '.rv-preview .md [data-sl], .rv-doc .g-mark[data-line]';

/**
 * Where the person is: the source line review-place.mjs keeps, the one in view whose top is nearest the top of the
 * view (nearest()), named so it’s found again in the block drawn anew; and the scroll box a wheel over it moves, with
 * its scrollTop. Full screen, that box is the review’s own, fixed over the whole window, so its top is the page’s.
 * @param {import('@playwright/test').Locator} block
 */
const placeOf = (block) =>
  block.evaluate((b, sel) => {
    const parts = [...b.querySelectorAll(sel)];
    let box = parts[0]?.parentElement ?? null;
    while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    const scroller = box ?? /** @type {Element} */ (document.scrollingElement);
    const viewTop = box ? box.getBoundingClientRect().top : 0;
    const lines = parts
      .map((el) => ({ key: el.dataset.sl ?? `line ${el.dataset.line}`, r: el.getBoundingClientRect() }))
      .filter((l) => l.r.bottom > viewTop)
      .map((l) => ({ key: l.key, top: l.r.top }));
    const gap = (/** @type {{ top: number }} */ l) => Math.abs(l.top - viewTop);
    const line = lines.reduce((best, l) => (gap(l) < gap(best) ? l : best));
    // The draft’s own height: full screen, the block keeps the height it had in the conversation.
    const draft = b.querySelector('.rv-doc, .rv-preview');
    return { ...line, scrollTop: scroller.scrollTop, height: draft ? draft.getBoundingClientRect().height : 0 };
  }, LINES);

/** Where a line placeOf() named is on the screen now. @param {import('@playwright/test').Locator} block @param {string} key */
const topOf = (block, key) =>
  block.evaluate(
    (b, { sel, key }) =>
      [...b.querySelectorAll(sel)].find((el) => (el.dataset.sl ?? `line ${el.dataset.line}`) === key)?.getBoundingClientRect().top ?? Number.NaN,
    {
      sel: LINES,
      key,
    },
  );

/**
 * A wheel turn of by px over the review. Its scroll box moves its way by the second frame, nothing holding it back;
 * and once the page holds still, the line read before it has moved exactly by px on the screen, nothing added or taken
 * back. The box may move less than by: a diagram drawn anew sizes itself as the turn brings it near (124 px taller in
 * this draft), and the view holds the place through that before the frame is painted. So the line is read only once
 * the page holds still.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block @param {number} by
 */
async function wheel(page, block, by) {
  const was = await placeOf(block);
  await page.mouse.wheel(0, by);
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const atOnce = (await placeOf(block)).scrollTop - was.scrollTop;
  expect.soft(atOnce * Math.sign(by), `a ${by} px wheel turn scrolls by the second frame`).toBeGreaterThan(0);
  await settled(page);
  expect.soft(Math.abs((await topOf(block, was.key)) - was.top + by), `what the person read moved by the turn’s ${-by} px, no more or less`).toBeLessThan(2);
}

for (const where of ['in the conversation', 'in a topic thread', 'full screen'])
  for (const view of ['Lines', 'Preview'])
    test(`${where}, in ${view}, a wheel turn over the review moves the view at once, and an agent’s reply after it keeps that place`, async ({ page }) => {
      // At revision 3 Lines opens on the diff from revision 2, and the draft has its diagram and image.
      const r = await room.open(page, `Wheel, ${where}, ${view}`, { revisions: 3, topic: where === 'in a topic thread' });
      if (where === 'full screen') await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
      await viewRadio(r.block, view).click();
      // Reviewers comment while the person reads: the review holds their place, until they move the view.
      r.comment();
      await synced(page, room.app);
      await expect(r.block.locator('.rv-thread .meta b', { hasText: /^critic$/ })).not.toHaveCount(0);
      await settled(page);
      // The pointer over the middle of what shows of the review: in a topic thread, that’s in the side panel.
      const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await r.block.boundingBox());
      const { height } = /** @type {{ height: number }} */ (page.viewportSize());
      await page.mouse.move(box.x + box.width / 2, (Math.max(box.y, 0) + Math.min(box.y + box.height, height)) / 2);
      // Down into the middle of the draft first, so there’s room to scroll back up.
      await page.mouse.wheel(0, 3000);
      await settled(page);
      await wheel(page, r.block, -400);
      const at = await placeOf(r.block);
      reply(r);
      await synced(page, room.app);
      await expect(r.block.getByText('Noted, thanks.'), 'the reply on every thread').not.toHaveCount(0);
      await settled(page);
      expect((await placeOf(r.block)).height, 'the reply grew the draft’s threads').toBeGreaterThan(at.height);
      expect.soft(Math.abs((await topOf(r.block, at.key)) - at.top), 'the line the person reads stays where it was').toBeLessThan(2);
      // The next wheel turn moves the view by its own amount: nothing of the first is replayed.
      await wheel(page, r.block, -200);
    });
