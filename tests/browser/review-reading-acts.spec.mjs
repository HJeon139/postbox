// What a person uses in a review, or goes on in, stays where it is while agents work on it, and as they use it (#2217,
// designs/review-cases.md, “Your place inside a comment”, rows 4.9 to 4.11; designs/architecture/reading-place.md, “The
// rule”): the button the mouse is on, the box they type in, the control the keyboard is on, a thread they open or
// close, and their own draft comment.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, settled } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import {
  away,
  drawnNow,
  openReading,
  PLACES,
  replyIn,
  reviseAbove,
  SHARED,
  scrollTo,
  staysThrough,
  toMiddle,
  topOf,
  update,
  withReplies,
} from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @typedef {import('./review-reading.mjs').Place} Place */
/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-reading-acts');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const MIDDLE = 430;
/** The two threads above the long one, the nearest last. @param {any} r */
const above = (r) =>
  r
    .itemOf()
    .block.threads.filter((/** @type {any} */ t) => t.line < r.line)
    .slice(-2);
const boxIn = (/** @type {any} */ r) => r.block.locator('textarea[data-new-comment]');
/** Focus as the keyboard leaves it, which shows. @param {import('@playwright/test').Locator} control */
async function tabTo(control) {
  await control.focus();
  await control.page().keyboard.press('Tab');
  await control.page().keyboard.press('Shift+Tab');
  await settled(control.page());
  await expect(control).toBeFocused();
  expect(await control.evaluate((n) => n.matches(':focus-visible')), 'its focus shows').toBe(true);
  await frames(control.page());
}

for (const [where, view] of SHARED) {
  test(`${where}, in ${view}, a comment box stays while a person types, and a button the mouse is on its way to goes before it`, async ({ page }) => {
    const r = await openReading(page, room, `Box and button, ${where}`, where, view);
    const [first, second] = above(r);
    await r.block.locator(`[data-reply="${first.id}"]`).click();
    await boxIn(r).fill('Half a thought');
    const resolve = r.block.locator(`[data-part="resolve:${second.id}"]`).first();
    await scrollTo(resolve, 560);
    const at = /** @type {{ x: number, y: number }} */ (await resolve.boundingBox());
    await page.mouse.move(at.x - 60, at.y + 6);
    await page.mouse.move(at.x + 12, at.y + 10, { steps: 4 });
    await frames(page);
    const between = (/** @type {any} */ t) => t.id === first.id || t.id === second.id;
    await staysThrough(room, resolve, 'the button, replies between it and the box', () => replyIn(r, between));
    await away(page);
    await frames(page);
    await boxIn(r).press('End');
    await page.keyboard.type('!');
    await scrollTo(boxIn(r), 300);
    await staysThrough(room, boxIn(r), 'the box, replies above it', () => replyIn(r, (t) => t.line <= first.line));
    await expect(boxIn(r)).toBeFocused();
    await expect(boxIn(r)).toHaveValue('Half a thought!');
  });

  test(`${where}, in ${view}, Submit review stays under the mouse as replies land above it`, async ({ page }) => {
    const r = await openReading(page, room, `Submit, ${where}`, where, view, { replies: 0 });
    // Messages after it, so the view is short of the conversation’s end, which it would follow.
    for (let i = 0; i < 12; i++) arrange.post(room.app.rt, r.where, { kind: 'agent', text: `Below ${i}. ${'words '.repeat(60)}` });
    // A comment of the person’s, so it can be pressed.
    await r.block.locator(`[data-reply="${r.long}"]`).click();
    await boxIn(r).fill('A thought');
    await page.keyboard.press('Control+Enter');
    await drawnNow(page, room);
    const submit = r.block.getByRole('button', { name: 'Submit review', exact: true });
    if (where !== 'full screen') await scrollTo(submit, 500);
    await submit.hover();
    await frames(page);
    await staysThrough(room, submit, 'the button', () => replyIn(r, (t) => t.line < r.line));
  });

  test(`${where}, in ${view}, a reply opened and typed by keyboard stays as replies land in its thread`, async ({ page }) => {
    const r = await openReading(page, room, `Replies by keyboard, ${where}`, where, view, { replies: 0 });
    const button = r.block.locator(`[data-reply="${r.long}"]`);
    await scrollTo(button, 300);
    await tabTo(button);
    await page.keyboard.press('Enter');
    await expect(boxIn(r)).toBeFocused();
    await page.keyboard.type('Half');
    await settled(page);
    await staysThrough(room, boxIn(r), 'the box', () => replyIn(r, (t) => t.id === r.long));
    await expect(boxIn(r)).toHaveValue('Half');
  });

  test(`${where}, in ${view}, the button the keyboard is on stays as replies land above it, until it’s out of sight`, async ({ page }) => {
    const r = await openReading(page, room, `Keyboard on a button, ${where}`, where, view);
    const [, near] = above(r);
    const reply = r.block.locator(`[data-reply="${near.id}"]`);
    // Below the middle, so the replies that land in its thread are above it and below what’s at the middle.
    await scrollTo(reply, 700);
    await tabTo(reply);
    await staysThrough(room, reply, 'the button', () => replyIn(r, (t) => t.id === near.id));
    await expect(reply).toBeFocused();
    await toMiddle(r.said(20));
    await staysThrough(room, r.said(20), 'what they read since', () => replyIn(r, (t) => t.id === near.id));
  });

  test(`${where}, in ${view}, in a taller window what’s at its middle now stays`, async ({ page }) => {
    const r = await openReading(page, room, `Taller window, ${where}`, where, view, { replies: 1 });
    await scrollTo(r.said(1), 440);
    await page.setViewportSize({ width: PLACES[where].width, height: 1500 });
    await settled(page);
    await frames(page);
    // The comment at the middle now, in another thread, and replies land in the one between.
    const id = await r.block.evaluate((b) => {
      const middle = [...b.querySelectorAll('[data-said]')].find((n) => n.getBoundingClientRect().bottom > 760);
      return /** @type {HTMLElement} */ (middle).dataset.said ?? '';
    });
    expect(id.startsWith(r.long), 'another thread’s').toBe(false);
    await staysThrough(room, r.block.locator(`[data-said="${id}"]`), 'it', () => replyIn(r, (t) => t.id === r.long));
  });

  for (const [how, press] of /** @type {[string, (line: import('@playwright/test').Locator) => Promise<void>][]} */ ([
    ['a click', (line) => line.click()],
    ['Enter', (line) => line.press('Enter')],
  ]))
    test(`${where}, in ${view}, a thread closed and opened by ${how} keeps its line where it was pressed, and through an update`, async ({ page }) => {
      const r = await openReading(page, room, `Opens by ${how}, ${where}`, where, view, { replies: 2 });
      const line = r.block.locator(`[data-part="thread:${r.long}"]`);
      await scrollTo(line, 380);
      if (how === 'Enter') await tabTo(line);
      await staysThrough(room, line, 'closed', () => press(line));
      await expect(line).toHaveAttribute('aria-expanded', 'false');
      await staysThrough(room, line, 'opened', () => press(line));
      await expect(line).toHaveAttribute('aria-expanded', 'true');
      await staysThrough(room, line, 'replies above', () => replyIn(r, (t) => t.line < r.line));
    });

  test(`${where}, in ${view}, the person’s draft comment stays as replies land above it, and what’s beside it as they delete it`, async ({ page }) => {
    const r = await openReading(page, room, `Own draft, ${where}`, where, view, { replies: 2 });
    await r.block.locator(`[data-reply="${r.long}"]`).click();
    await boxIn(r).fill('My draft words\n\nin two\n\nparagraphs');
    await page.keyboard.press('Control+Enter');
    await settled(page);
    await away(page);
    const mine = r.block.getByText('My draft words');
    await page.evaluate(() => /** @type {HTMLElement | null} */ (document.activeElement)?.blur());
    await toMiddle(mine);
    await staysThrough(room, mine, 'the draft comment', () => replyIn(r, (t) => t.id === r.long));
    const remove = r.block.getByRole('button', { name: /^Delete your comment/ });
    await scrollTo(remove, 400);
    await tabTo(remove);
    // The last reply in the thread, just above the draft comment.
    const last = r.block.locator(`[data-thread="${r.long}"] > [data-said]`).last();
    await staysThrough(room, last, 'the reply before it', () => page.keyboard.press('Enter'));
    await expect(mine, 'deleted').toHaveCount(0);
  });

  test(`${where}, in ${view}, the reply read stays as its thread is resolved, and opened again, with a reply`, async ({ page }) => {
    const r = await openReading(page, room, `Resolved meanwhile, ${where}`, where, view);
    await toMiddle(r.said(20));
    const become = (/** @type {string} */ status) =>
      update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (t.id === r.long ? { ...withReplies(t, 1), status } : t)) });
    await staysThrough(room, r.said(20), 'resolved', () => become('resolved'));
    await staysThrough(room, r.said(20), 'opened again', () => become('open'));
  });

  test(`${where}, in ${view}, the person’s own change of view keeps the header they used where it is`, async ({ page }) => {
    const r = await openReading(page, room, `Changes view, ${where}`, where, view, { replies: 2 });
    const other = view === 'Preview' ? 'Lines' : 'Preview';
    // Full screen, the header sticks to the top.
    if (where !== 'full screen') await scrollTo(viewRadio(r.block, view), 90);
    await tabTo(viewRadio(r.block, view));
    const was = await topOf(viewRadio(r.block, view));
    await viewRadio(r.block, other).focus();
    await page.keyboard.press('Enter');
    await drawnNow(page, room);
    await expect(viewRadio(r.block, other)).toBeFocused();
    expect(Math.abs((await topOf(viewRadio(r.block, other))) - was)).toBeLessThan(2);
  });
}

/** Where words in the review are on the screen: their own row, in a paragraph taller than the view. @param {any} block @param {string} words */
const rowOf = (block, words) =>
  block.evaluate((/** @type {Element} */ b, /** @type {string} */ find) => {
    const walk = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      const at = /** @type {Text} */ (t).data.indexOf(find);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(t, at);
      range.setEnd(t, at + find.length);
      return range.getBoundingClientRect().top;
    }
    return Number.NaN;
  }, words);
/** A reviewer comments on line 3, near the top. @param {any} r */
const commentsAbove = async (r) =>
  expect((await r.tools('critic').review_block({ blockId: r.blockId, verdict: 'comment', comments: [{ line: 3, text: 'Say why.\n\nAnd when.' }] })).ok).toBe(
    true,
  );

for (const view of ['Preview', 'Lines'])
  test(`in ${view}, the row a person reads in a paragraph taller than the view stays as a comment lands above`, async ({ page }) => {
    const words = Array.from({ length: 1800 }, (_v, i) => (i % 100 === 50 ? `[link](https://example.com/${i})` : `word${i}`)).join(' ');
    const after = Array.from({ length: 40 }, (_v, i) => `After ${i}.`).join('\n\n');
    const r = await room.open(page, `Long paragraph, ${view}`, { content: `# T\n\nFirst.\n\n${words}\n\n${after}` });
    await viewRadio(r.block, view).click();
    await settled(page);
    await away(page);
    const off = (await rowOf(r.block, 'word1240')) - MIDDLE;
    await page.evaluate((by) => document.documentElement.scrollBy(0, by), off);
    await settled(page);
    await frames(page);
    const was = await rowOf(r.block, 'word1240');
    expect(was, 'the row, at the middle').toBeGreaterThan(300);
    await commentsAbove(r);
    await drawnNow(page, room);
    await expect(r.block.locator('[data-thread]')).toHaveCount(1);
    expect(Math.abs((await rowOf(r.block, 'word1240')) - was)).toBeLessThan(2);
  });

test('of two links that read the same, the one the mouse is on stays, not the other', async ({ page }) => {
  const content = Array.from({ length: 60 }, (_v, i) =>
    i % 20 === 5 ? `See [the plan](https://example.com/plan) in part ${i}.` : `Paragraph number ${i}.`,
  ).join('\n\n');
  const r = await room.open(page, 'Same link twice', { content });
  const link = r.block.getByRole('link', { name: 'the plan' }).nth(1);
  await toMiddle(link);
  await link.hover();
  await frames(page);
  await staysThrough(room, link, 'the link', () => commentsAbove(r));
  await expect(r.block.locator('[data-thread]')).toHaveCount(1);
});

test('the line whose number the mouse is on stays as a revision puts lines above it', async ({ page }) => {
  const r = await openReading(page, room, 'Mouse on a number', 'in the conversation', 'Lines', { replies: 0 });
  const number = (/** @type {number} */ n) => r.block.locator(`.g-mark[data-line="${n}"]`);
  await scrollTo(number(r.line), 500);
  await number(r.line).hover();
  await frames(page);
  const was = await topOf(number(r.line));
  await reviseAbove(r);
  await drawnNow(page, room);
  expect(Math.abs((await topOf(number(r.line + 12))) - was), 'on its new line').toBeLessThan(2);
});

test('with something over the page, what was read under it stays', async ({ page }) => {
  const r = await openReading(page, room, 'Under a cover', 'in the conversation', 'Preview');
  await toMiddle(r.said(20));
  await page.evaluate(() => {
    const cover = document.createElement('div');
    cover.id = 'cover';
    cover.style.cssText = 'position: fixed; inset: 0; z-index: 99';
    document.body.append(cover);
  });
  await page.mouse.move(400, 400, { steps: 4 });
  await frames(page);
  await staysThrough(room, r.said(20), 'the reply', () => replyIn(r, (t) => t.line < r.line));
});

test('a window made narrower after an update keeps the reply read', async ({ page }) => {
  const r = await openReading(page, room, 'Narrower', 'in the conversation', 'Preview');
  await toMiddle(r.said(20));
  await staysThrough(room, r.said(20), 'the update', () => replyIn(r, (t) => t.id === r.long));
  await staysThrough(room, r.said(20), 'and the window', () => page.setViewportSize({ width: 1000, height: 900 }));
});
