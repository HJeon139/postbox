// What the wheel specs share: a review open and scrolled into its draft, the author’s reply, where the draft’s lines
// are on the screen, and a wheel turn checked as it lands (review-wheel.spec.mjs, review-wheel-race.spec.mjs).

import { expect } from '@playwright/test';
import { settled, synced } from './postbox.mjs';
import { openThreads, viewRadio } from './review.mjs';
import { draftAt } from './review-rounds.mjs';
/** @typedef {Awaited<ReturnType<typeof import('./review-rounds.mjs').roundsRoom>>} Room */

/**
 * The author replies to every thread, or to those on lines before one, the text as it is: an update of the threads
 * alone, no revision. With more, a paragraph goes after the draft’s last too, which makes it a revision. Returns how
 * many threads it replied to.
 * @param {Awaited<ReturnType<Room['open']>>} r @param {number} [before]  the line
 * @param {string} [more]
 */
export async function reply(r, before = Infinity, more = '') {
  const b = r.itemOf().block;
  let n = 0;
  const threads = (b.threads ?? []).map((/** @type {any} */ t) =>
    t.line < before && ++n ? { ...t, comments: [...t.comments, { author: '@author', text: 'Noted, thanks.' }] } : t,
  );
  const { id, type, version, title, fallback, format, content } = b;
  const said = await r
    .tools('author')
    .update_block({ block: { id, type, version, title, fallback, format, content: more ? `${content}\n\n${more}` : content, threads } });
  expect(said.ok, said.message).toBe(true);
  return n;
}

/** A review’s parts that start on a source line, as review-mark.mjs finds them: Preview’s runs of text, Lines’ line marks. */
export const LINES = '.rv-preview .md [data-sl], .rv-doc .g-mark[data-line]';

/**
 * The scroll box a wheel over the review moves, by its scrollTop, and the draft’s own height: full screen, the block
 * keeps the height it had in the conversation. @param {import('@playwright/test').Locator} block
 */
export const scrollOf = (block) =>
  block.evaluate((b, sel) => {
    let box = b.querySelector(sel)?.parentElement ?? null;
    while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    const scroller = box ?? /** @type {Element} */ (document.scrollingElement);
    return { scrollTop: scroller.scrollTop, height: b.querySelector('.rv-doc, .rv-preview')?.getBoundingClientRect().height ?? 0 };
  }, LINES);

/**
 * What the person reads with the mouse over the review: the comment or the line under it, or just below it in a gap,
 * found again in the block drawn anew. @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block
 */
export async function underMouse(page, block) {
  const selector = await page.evaluate(
    ({ x, y }) => {
      for (const below of [0, 12, 24, 36]) {
        const at = document.elementFromPoint(x, y + below);
        const said = /** @type {HTMLElement | null | undefined} */ (at?.closest('[data-said]'));
        if (said) return `[data-said="${said.dataset.said}"]`;
        // A thread’s line, its buttons, or the space around them.
        const thread = /** @type {HTMLElement | null | undefined} */ (at?.closest('.rv-thread[data-thread]'));
        if (thread) return `[data-part="${at?.closest('.rv-thread-actions') ? 'buttons' : 'thread'}:${thread.dataset.thread}"]`;
        const run = /** @type {HTMLElement | null | undefined} */ (at?.closest('.rv-preview [data-sl]'));
        if (run) return `.rv-preview [data-sl="${run.dataset.sl}"]${run.dataset.sc ? `[data-sc="${run.dataset.sc}"]` : ''}`;
        const mark = /** @type {HTMLElement | null | undefined} */ (at?.closest('.rv-line, .rv-u')?.querySelector('.g-mark'));
        if (mark) return `.g-mark[data-line="${mark.dataset.line}"]`;
      }
      throw new Error('Nothing to read under the mouse.');
    },
    await pointAt(page, block),
  );
  return block.locator(selector);
}

/**
 * A wheel turn of by px over the review. Its scroll box moves its way by the second frame, nothing holding it back;
 * and once the page holds still, what’s in sight has moved by px on the screen, nothing added or taken back. The box
 * may move less than by: a diagram drawn anew sizes itself as the turn brings it near (124 px taller in this draft),
 * and the review holds the place through that before the frame is painted. So the lines are read only once the page
 * holds still. A line that the turn took past the diagram moves by its growth as well, and rightly, so it’s the lines
 * in sight that count (expectMovedBy).
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block @param {number} by
 */
export async function wheel(page, block, by) {
  const from = (await scrollOf(block)).scrollTop;
  const was = await linesOf(block);
  await page.mouse.wheel(0, by);
  await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))));
  const atOnce = (await scrollOf(block)).scrollTop - from;
  // A quarter of it at least, which a turn held back doesn’t reach: the diagram’s growth, taken back in the same
  // frame, leaves 76 px of a 200 px turn.
  expect.soft(atOnce * Math.sign(by), `a ${by} px wheel turn scrolls by the second frame`).toBeGreaterThan(Math.abs(by) / 4);
  await settled(page);
  expectMovedBy(await movesSince(block, was), -by, -by, `the ${by} px turn`);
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
 * Where each of the draft’s lines is on the screen, by its source line, and the view’s top and height.
 * @param {import('@playwright/test').Locator} block
 */
export const linesOf = (block) =>
  block.evaluate((b, sel) => {
    const parts = [...b.querySelectorAll(sel)];
    let box = parts[0]?.parentElement ?? null;
    while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    const top = box ? box.getBoundingClientRect().top : 0;
    const height = box ? box.clientHeight : innerHeight;
    // The first one that shows can start above the top of the view.
    const first = parts.find((el) => el.getBoundingClientRect().bottom > top);
    return {
      top,
      height,
      first: first && (first.dataset.sl ?? `line ${first.dataset.line}`),
      at: Object.fromEntries(parts.map((el) => [el.dataset.sl ?? `line ${el.dataset.line}`, el.getBoundingClientRect().top])),
    };
  }, LINES);

/**
 * Puts the pointer over the middle of what shows of the review: in a topic thread, that’s in the side panel.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block
 */
export async function pointAt(page, block) {
  const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await block.boundingBox());
  const { height } = /** @type {{ height: number }} */ (page.viewportSize());
  const at = { x: box.x + box.width / 2, y: (Math.max(box.y, 0) + Math.min(box.y + box.height, height)) / 2 };
  await page.mouse.move(at.x, at.y);
  return at;
}

/**
 * ArrowUp, and its animated scroll to its end: Chromium drops a key that comes just as the last one’s ends on a busy
 * page, whatever the page does (up to 5 of 20 with nothing updating, none of 480 pressed after it). A scrollend can be
 * for a move the page made in the middle of it, as the review puts the place back, so the box is still for a while too.
 * @param {import('@playwright/test').Page} page
 */
export async function arrowUp(page) {
  const ended = await page.evaluateHandle(() => ({
    scroll: new Promise((ok) => {
      const still = () => {
        let quiet = 0;
        const heard = () => (quiet = 0);
        addEventListener('scroll', heard, true);
        const frame = () => {
          if (++quiet > 6) {
            removeEventListener('scroll', heard, true);
            ok(null);
          } else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      };
      addEventListener('scrollend', still, { capture: true, once: true });
    }),
  }));
  await page.keyboard.press('ArrowUp');
  await ended.evaluate((e) => e.scroll.then(() => {}));
}

/**
 * A finger drags down by px, 15 px a frame, and rests before it lifts, so nothing flings. Point by point, since
 * Chromium’s own synthesized touch gesture scrolls nothing on Linux.
 * @param {import('@playwright/test').Page} page @param {{ x: number }} at @param {number} px
 */
export async function drag(page, { x }, px) {
  const cdp = await page.context().newCDPSession(page);
  const nextFrame = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));
  const from = 150;
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] });
  for (let d = 15; d <= px; d += 15) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: from + d }] });
    await nextFrame();
  }
  for (let i = 0; i < 8; i++) await nextFrame();
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

/** The places a review is read in. */
export const PLACES = ['in the conversation', 'in a topic thread', 'full screen'];
/** Each place, with the two views shared out among them: what a case checks is the same code in either. */
export const SHARED = /** @type {const} */ ([
  ['in the conversation', 'Preview'],
  ['in a topic thread', 'Lines'],
  ['full screen', 'Lines'],
]);

/**
 * Opens the review at revision 3 (Lines opens on the diff from revision 2, and the draft has its diagram and image)
 * where and in view, has the reviewers comment while the person reads, which the review holds them through, and
 * scrolls 3,000 px down into the draft with the pointer over it, so there’s room to scroll back up. Drawn, the
 * diagram is drawn once first, so drawn anew it starts at its size; followed, another review comes after it, so an
 * update moves it to the end of the conversation.
 * @param {import('@playwright/test').Page} page @param {Room} room @param {string} title @param {string} where
 * @param {string} view @param {{ drawn?: boolean, followed?: boolean }} [o]
 */
export async function openScrolled(page, room, title, where, view, { drawn = false, followed = false } = {}) {
  const r = await room.open(page, title, { revisions: 3, topic: where === 'in a topic thread' });
  if (followed) {
    const block = { id: `after-${r.blockId}`, type: 'review', version: 1, title: 'after.md', fallback: 'Another', format: 'markdown', content: draftAt(1) };
    const said = r.tools('author').show_block({ block });
    expect(said.ok, said.message).toBe(true);
    await synced(page, room.app);
    await settled(page);
  }
  if (where === 'full screen') await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await viewRadio(r.block, view).click();
  if (drawn) {
    const diagram = r.block.getByTitle('Diagram');
    await diagram.scrollIntoViewIfNeeded();
    await expect(diagram).toHaveAttribute('data-sized', '1');
    // This scroll by script is over before anyone comments: the panel can put back one it hasn’t heard of yet.
    await settled(page);
  }
  await r.comment();
  // Finished threads aren’t in the draft (#2213), and the scroll has to stop short of the page’s end, which the
  // conversation would follow: open ones make it tall.
  await r.spread();
  await synced(page, room.app);
  await openThreads(r.block);
  await expect(r.block.getByText(/^@critic on line \d+ in revision 3/)).not.toHaveCount(0);
  await settled(page);
  await pointAt(page, r.block);
  await page.mouse.wheel(0, 3000);
  await settled(page);
  if (where !== 'full screen') await expect(page.locator('.transcript', { has: r.block }), 'short of the end').toHaveAttribute('data-view-mode', 'reading');
  return r;
}

/**
 * Counts how far the browser scrolls the review’s box from now on, up as positive: all of its scroll but what the page
 * writes to scrollTop itself. Under load Chromium can scroll a few pixels less than its turns asked for (237 of 240 px),
 * and the review keeps every pixel of what it did scroll. Read it with the function returned.
 * @param {import('@playwright/test').Locator} block
 */
export async function browserScroll(block) {
  const count = await block.evaluateHandle((b, sel) => {
    let at = b.querySelector(sel)?.parentElement ?? null;
    while (at && !(/auto|scroll/.test(getComputedStyle(at).overflowY) && at.scrollHeight > at.clientHeight)) at = at.parentElement;
    const box = at ?? /** @type {Element} */ (document.scrollingElement);
    const own = /** @type {PropertyDescriptor & { get: () => number }} */ (Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'));
    const from = box.scrollTop;
    let written = 0;
    Object.defineProperty(box, 'scrollTop', {
      configurable: true,
      get: () => own.get.call(box),
      set: (to) => {
        const was = own.get.call(box);
        own.set?.call(box, to);
        written += own.get.call(box) - was;
      },
    });
    return { up: () => from + written - own.get.call(box) };
  }, LINES);
  return () => count.evaluate((c) => c.up());
}

/**
 * How far each line in sight now has moved since was (linesOf), to a tenth of a pixel.
 * @param {import('@playwright/test').Locator} block @param {Awaited<ReturnType<typeof linesOf>>} was
 */
export async function movesSince(block, was) {
  const now = await linesOf(block);
  return Object.entries(now.at)
    .filter(([key, top]) => key in was.at && (key === now.first || top >= now.top) && top < now.top + now.height)
    .map(([key, top]) => Math.round((top - was.at[key]) * 10) / 10);
}

/**
 * Checks that a line in sight moved by the person’s scroll, from least to most px, within 2 px. The place the page
 * keeps is what’s under the mouse as the reply is drawn, which a spec can’t know: so of the lines in
 * sight, one moved by the scroll. A redraw can change the space between two lines (a thread’s box drawn anew), which
 * moves the lines past the kept one by as much, and rightly; without the hold, every line moved by the threads grown
 * above too, hundreds of pixels more. @param {number[]} moves @param {number} least @param {number} most @param {string} what
 */
export function expectMovedBy(moves, least, most, what) {
  const kept = moves.some((m) => m > least - 2 && m < most + 2);
  expect.soft(kept, `a line in sight moved by ${what}: ${least === most ? least : `${least} to ${most}`} px; moves ${moves.join(', ')}`).toBe(true);
}

/**
 * A figure of the draft above the view takes a size 200 px taller, as a diagram’s frame does once it has drawn, and no
 * line in sight moves.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block
 */
export async function sizesWithoutMoving(page, block) {
  const was = await linesOf(block);
  const grown = await block.evaluate((b, top) => {
    const figure = [...b.querySelectorAll('iframe, img')].find((f) => f.getBoundingClientRect().bottom < top);
    if (!(figure instanceof HTMLElement)) return false;
    figure.style.height = `${figure.getBoundingClientRect().height + 200}px`;
    return true;
  }, was.top);
  expect(grown, 'a figure above the view').toBe(true);
  await settled(page);
  expectMovedBy(await movesSince(block, was), 0, 0, 'nothing');
}

/**
 * Waits for the page to hold still and the person’s scroll to be over: a key’s is animated, with frames at its start and
 * its end that move nothing, so the box has to stay where it is for a dozen.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block
 */
export async function scrolled(page, block) {
  await settled(page);
  await block.evaluate(
    (b) =>
      new Promise((ok) => {
        const top = () => (b.querySelector('.rv-full') ?? b.closest('.sp-body') ?? document.scrollingElement)?.scrollTop;
        let at = top();
        let still = 0;
        const frame = () => {
          still = top() === at ? still + 1 : 0;
          at = top();
          if (still > 12) ok(null);
          else requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
      }),
  );
  await settled(page);
}

/**
 * Waits for the person’s scroll to start, which a key’s can do some frames after it, and to end. Returns where el is then.
 * @param {import('@playwright/test').Page} page @param {import('@playwright/test').Locator} block
 * @param {import('@playwright/test').Locator} el @param {number} before  its top before the scroll
 */
export async function moved(page, block, el, before) {
  const top = () => el.evaluate((x) => x.getBoundingClientRect().top);
  await expect.poll(async () => Math.abs((await top()) - before), { message: 'the view moved' }).toBeGreaterThan(50);
  await scrolled(page, block);
  return top();
}
