// What a person reads inside a comment stays where it is while agents work on the review (#2217, designs/review-cases.md,
// “Your place inside a comment”, rows 4.1 to 4.6; designs/architecture/reading-place.md): a reply in a long thread,
// with the mouse on it or away, in each place a review is read in. What the person does themself is in
// review-reading-acts.spec.mjs, and full screen’s own cases in review-reading-full.spec.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, frames } from './postbox.mjs';
import {
  away,
  drawnNow,
  finish,
  openAll,
  openReading,
  PLACES,
  pointOn,
  replyIn,
  reviseAbove,
  SHARED,
  staysThrough,
  toMiddle,
  topOf,
  VIEWS,
} from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { browserScroll } from './review-wheel.mjs';

/** @typedef {import('./review-reading.mjs').Place} Place */
/** @typedef {import('./review-reading.mjs').Reading} Reading */
/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-reading');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

for (const where of /** @type {Place[]} */ (Object.keys(PLACES)))
  for (const view of VIEWS)
    test(`${where}, in ${view}, the reply a person reads in a long thread stays as agents reply in it, above it, and revise the draft`, async ({ page }) => {
      const r = await openReading(page, room, `Reads a reply, ${where}, ${view}`, where, view);
      const reply = r.said(20);
      for (const [mouse, put] of /** @type {[string, () => unknown][]} */ ([
        ['the mouse away', () => away(page)],
        ['the mouse on it', () => pointOn(reply)],
      ])) {
        await away(page);
        await toMiddle(reply);
        await put();
        await staysThrough(room, reply, `${mouse}, replies above`, () => replyIn(r, (t) => t.line < r.line));
        await staysThrough(room, reply, `${mouse}, replies at its thread’s end`, () => replyIn(r, (t) => t.id === r.long));
        await staysThrough(room, reply, `${mouse}, replies in every thread`, () => replyIn(r, () => true));
      }
      await staysThrough(room, reply, 'six paragraphs put in above', () => reviseAbove(r));
    });

for (const [where, view] of SHARED)
  test(`${where}, in ${view}, the reply a person reads on an older revision stays as threads above and below it finish`, async ({ page }) => {
    const r = await openReading(page, room, `Reads revision 1, ${where}`, where, view);
    await finish(r, (t) => t.id === r.long);
    await reviseAbove(r);
    await drawnNow(page, room);
    await r.block.locator('.rv-revision').click();
    await page
      .getByRole('menu', { name: 'Revisions' })
      .getByRole('menuitem', { name: /^Revision 1\b/ })
      .click();
    await expect(r.block.locator('.rv-revision')).toContainText('Revision 1');
    await openAll(r.block);
    await away(page);
    await toMiddle(r.said(20));
    await staysThrough(room, r.said(20), 'threads above finish', () => finish(r, (t) => t.line < r.line + 12));
    await staysThrough(room, r.said(20), 'threads below finish', () => finish(r, () => true));
  });

for (const [where, view] of SHARED) {
  test(`${where}, in ${view}, a short thread that leaves the draft leaves its line where it is`, async ({ page }) => {
    const r = await openReading(page, room, `Short thread leaves, ${where}`, where, view, { replies: 0 });
    const line = r.block.locator(view === 'Preview' ? '.rv-preview .md > p' : '.rv-line > .tx', { hasText: 'Paragraph 31 ' });
    await toMiddle(r.said(0));
    await finish(r, (t) => t.id === r.long);
    await drawnNow(page, room);
    await staysThrough(room, line, 'its thread leaves, and the text above grows', () => reviseAbove(r));
    await expect(r.said(0), 'the thread left').toHaveCount(0);
  });

  test(`${where}, in ${view}, a thread longer than the view that leaves the draft brings its line to the top`, async ({ page }) => {
    const r = await openReading(page, room, `Long thread leaves, ${where}`, where, view);
    const line = r.block.locator(view === 'Preview' ? '.rv-preview .md > p' : '.rv-line > .tx', { hasText: 'Paragraph 31 ' });
    await toMiddle(r.said(20));
    await staysThrough(room, r.said(20), 'it resolves, and nothing of it leaves yet', () => finish(r, (t) => t.id === r.long));
    await reviseAbove(r);
    await drawnNow(page, room);
    await expect(r.said(20), 'the thread left').toHaveCount(0);
    const below = (await topOf(line)) - (await topOfView(r));
    expect(below, 'its line, at the top of what shows').toBeGreaterThanOrEqual(0);
    expect(below).toBeLessThan(40);
  });

  test(`${where}, in ${view}, a thread read at its end that leaves the draft leaves the text after it where it is`, async ({ page }) => {
    const r = await openReading(page, room, `Its end leaves, ${where}`, where, view);
    const after = r.block.locator(view === 'Preview' ? '.rv-preview .md > p' : '.rv-line > .tx', { hasText: 'Paragraph 32 ' });
    await toMiddle(r.said(39));
    await expect(after, 'in sight under it').toBeInViewport();
    await finish(r, (t) => t.id === r.long);
    await drawnNow(page, room);
    await staysThrough(room, after, 'the paragraph after it', () => reviseAbove(r));
    await expect(r.said(39), 'the thread left').toHaveCount(0);
  });

  test(`${where}, in ${view}, updates in the middle of a wheel turn take nothing from it, with a reply as what’s read`, async ({ page }) => {
    const r = await openReading(page, room, `Turns the wheel, ${where}`, where, view);
    await toMiddle(r.said(20));
    await pointOn(r.said(20));
    const was = await topOf(r.said(20));
    const scrolledUp = await browserScroll(r.block);
    for (let turn = 1; turn <= 20; turn++) {
      await page.mouse.wheel(0, -20);
      await frames(page);
      if (turn === 5) await replyIn(r, (t) => t.line < r.line);
      if (turn === 12) await reviseAbove(r);
    }
    await drawnNow(page, room);
    const by = await scrolledUp();
    expect(by, 'twenty 20 px turns scroll').toBeGreaterThan(350);
    expect(Math.abs((await topOf(r.said(20))) - was - by), 'by what the browser scrolled, no more and no less').toBeLessThan(2);
  });
}

/** The top of what shows of the review: below the bar, the panel’s header, or the review’s own. @param {Reading} r */
const topOfView = (r) =>
  r.block.evaluate((b) => {
    const over = b.querySelector('.rv-full > .block-head') ?? (b.closest('.sp-body') ? null : document.querySelector('header.topbar'));
    return over?.getBoundingClientRect().bottom ?? b.closest('.sp-body')?.getBoundingClientRect().top ?? 0;
  });
