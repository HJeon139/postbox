// What the wheel specs share: the author’s reply, where the draft’s lines are on the screen, and a wheel turn checked
// as it lands (review-wheel.spec.mjs).

import { expect } from '@playwright/test';
import { settled } from './postbox.mjs';
/** @typedef {Awaited<ReturnType<typeof import('./review-rounds.mjs').roundsRoom>>} Room */

/**
 * The author replies to every thread, or to those on lines before one, the text as it is: an update of the threads
 * alone, no revision. Returns how many threads it replied to.
 * @param {Awaited<ReturnType<Room['open']>>} r @param {number} [before]  the line
 */
export function reply(r, before = Infinity) {
  const b = r.itemOf().block;
  let n = 0;
  const threads = (b.threads ?? []).map((/** @type {any} */ t) =>
    t.line < before && ++n ? { ...t, comments: [...t.comments, { author: '@author', text: 'Noted, thanks.' }] } : t,
  );
  const { id, type, version, title, fallback, format, content } = b;
  const said = r.tools('author').update_block({ block: { id, type, version, title, fallback, format, content, threads } });
  expect(said.ok, said.message).toBe(true);
  return n;
}

/** A review’s parts that start on a source line, as review-place.mjs finds them: Preview’s runs of text, Lines’ line marks. */
export const LINES = '.rv-preview .md [data-sl], .rv-doc .g-mark[data-line]';

/**
 * Where the person is: the source line review-place.mjs keeps, the one in view whose top is nearest the top of the
 * view (nearest()), named so it’s found again in the block drawn anew; and the scroll box a wheel over it moves, with
 * its scrollTop. Full screen, that box is the review’s own, fixed over the whole window, so its top is the page’s.
 * @param {import('@playwright/test').Locator} block
 */
export const placeOf = (block) =>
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
export const topOf = (block, key) =>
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
export async function wheel(page, block, by) {
  const was = await placeOf(block);
  await page.mouse.wheel(0, by);
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const atOnce = (await placeOf(block)).scrollTop - was.scrollTop;
  // A quarter of it at least, which a turn held back doesn’t reach: a diagram that sizes as the turn brings it near
  // takes back its 124 px of growth in the same frame, 76 px left of a 200 px turn.
  expect.soft(atOnce * Math.sign(by), `a ${by} px wheel turn scrolls by the second frame`).toBeGreaterThan(Math.abs(by) / 4);
  await settled(page);
  expect.soft(Math.abs((await topOf(block, was.key)) - was.top + by), `what the person read moved by the turn’s ${-by} px, no more or less`).toBeLessThan(2);
}

/**
 * The source line of the last part of the draft that ends more than px above the top of the view: a thread on a line
 * before it is drawn above that part, out of the view after px of scrolling up.
 * @param {import('@playwright/test').Locator} block @param {number} px
 */
export const lineAbove = (block, px) =>
  block.evaluate(
    (b, { sel, px }) => {
      const parts = [...b.querySelectorAll(sel)];
      let box = parts[0]?.parentElement ?? null;
      while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
      const cut = (box ? box.getBoundingClientRect().top : 0) - px;
      const last = parts.filter((el) => el.getBoundingClientRect().bottom < cut).at(-1);
      return last ? Number(last.dataset.sl ?? last.dataset.line) : 0;
    },
    { sel: LINES, px },
  );

/**
 * Where each of the draft’s lines is on the screen, by the key placeOf() names it by, and the view’s top and height.
 * @param {import('@playwright/test').Locator} block
 */
export const linesOf = (block) =>
  block.evaluate((b, sel) => {
    const parts = [...b.querySelectorAll(sel)];
    let box = parts[0]?.parentElement ?? null;
    while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    const top = box ? box.getBoundingClientRect().top : 0;
    const height = box ? box.clientHeight : innerHeight;
    return { top, height, at: Object.fromEntries(parts.map((el) => [el.dataset.sl ?? `line ${el.dataset.line}`, el.getBoundingClientRect().top])) };
  }, LINES);

/**
 * Puts the pointer over the middle of what shows of the review: in a topic thread, that’s in the side panel.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block
 */
export async function pointAt(page, block) {
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await block.boundingBox());
  const { height } = /** @type {{ height: number }} */ (page.viewportSize());
  await page.mouse.move(box.x + box.width / 2, (Math.max(box.y, 0) + Math.min(box.y + box.height, height)) / 2);
}
