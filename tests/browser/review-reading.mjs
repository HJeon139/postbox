// What the specs of a person’s place in a review share (review-reading*.spec.mjs, designs/review-cases.md, “Your place
// inside a comment”, #2217): a review with an open thread on every other paragraph, one of them 40 comments long, in
// each place it’s read in; putting something where the person reads; and what agents do meanwhile.

import { expect } from '@playwright/test';
import { frames, settled, synced } from './postbox.mjs';
import { openThreads, viewRadio } from './review.mjs';
import { lineOf } from './review-rounds.mjs';

/** @typedef {Awaited<ReturnType<typeof import('./review-rounds.mjs').roundsRoom>>} Room */
/** @typedef {Awaited<ReturnType<typeof openReading>>} Reading */
/** @typedef {import('@playwright/test').Locator} Locator */

/** The places a review is read in (designs/review-cases.md, row 4.6), each with the window it’s in. */
export const PLACES = {
  'in the conversation': { width: 1440, topic: false, full: false },
  'in a topic thread': { width: 1440, topic: true, full: false },
  'in a topic thread at 375 px': { width: 375, topic: true, full: false },
  'full screen': { width: 1440, topic: false, full: true },
};
/** @typedef {keyof typeof PLACES} Place */
export const VIEWS = ['Preview', 'Lines'];
/** Each place, with the two views shared out among them: what a case checks is the same code in either. */
export const SHARED = /** @type {[Place, string][]} */ ([
  ['in the conversation', 'Preview'],
  ['in a topic thread', 'Lines'],
  ['in a topic thread at 375 px', 'Preview'],
  ['full screen', 'Lines'],
]);

/** A thread with n more replies, each long enough to wrap in a panel. @param {any} t @param {number} n */
export const withReplies = (t, n) => ({
  ...t,
  comments: [
    ...t.comments,
    ...Array.from({ length: n }, (_v, i) => ({ author: '@author', text: `Reply ${i}: this is long enough to wrap in a panel, and to read twice.` })),
  ],
});
/** The author updates the review: threads, or its text. @param {any} r @param {Record<string, any>} over */
export async function update(r, over) {
  const { id, type, version, title, fallback, format, content, threads } = r.itemOf().block;
  const said = await r.tools('author').update_block({ block: { id, type, version, title, fallback, format, content, threads, ...over } });
  expect(said.ok, said.message).toBe(true);
}
/** The author replies twice in each thread which picks. @param {any} r @param {(t: any) => boolean} which */
export const replyIn = (r, which) => update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (which(t) ? withReplies(t, 2) : t)) });
/** The author says each open thread which picks is done, and its reviewer resolves it. @param {any} r @param {(t: any) => boolean} which */
export async function finish(r, which) {
  await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (t.status === 'open' && which(t) ? { ...t, status: 'resolved' } : t)) });
  await r.settle();
}
/** The author revises it, with six paragraphs put in at the top, which moves every line down 12. @param {any} r */
export async function reviseAbove(r) {
  const was = r.itemOf().block.content;
  const added = Array.from({ length: 6 }, (_v, i) => `Put in at the top, ${i}.`).join('\n\n');
  await update(r, { content: was.replace('# The storage plan\n', `# The storage plan\n\n${added}\n`), previous: was });
}

/** Once the page has drawn what agents did, and holds still. @param {import('@playwright/test').Page} page @param {Room} room */
export async function drawnNow(page, room) {
  await synced(page, room.app);
  await settled(page);
  await frames(page);
  await settled(page);
}

/** Opens every thread, whole. @param {Locator} block */
export async function openAll(block) {
  await openThreads(block);
  // On the block that’s on the page, and as no press had been, as openThreads’ are.
  const unfold = () =>
    block.evaluate((b) => {
      if (!b.isConnected) return false;
      for (const more of b.querySelectorAll('[data-part^="more:"]')) /** @type {HTMLElement} */ (more).click();
      /** @type {HTMLElement | null} */ (document.activeElement)?.blur();
      return true;
    });
  await expect.poll(unfold, { message: 'the folded replies to show' }).toBe(true);
  await settled(block.page());
}

/**
 * Opens a review in a place and a view, with every thread open: long is the thread on paragraph 31, with replies after
 * its first comment, and said(i) its comment i.
 * @param {import('@playwright/test').Page} page @param {Room} room @param {string} title @param {Place} where
 * @param {string} view @param {{ replies?: number }} [o]
 */
export async function openReading(page, room, title, where, view, { replies = 39 } = {}) {
  const { width, topic, full } = PLACES[where];
  await page.setViewportSize({ width, height: 900 });
  const r = await room.open(page, title, { topic });
  if (full) await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await viewRadio(r.block, view).click();
  await r.spread();
  const line = lineOf(1, 31);
  const long = r.itemOf().block.threads.find((/** @type {any} */ t) => t.line === line).id;
  if (replies) await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => (t.id === long ? withReplies(t, replies) : t)) });
  await drawnNow(page, room);
  await openAll(r.block);
  await away(page);
  return { ...r, long, line, said: (/** @type {number} */ i) => r.block.locator(`[data-said="${long}:${i}"]`) };
}

/** The mouse, off everything read. @param {import('@playwright/test').Page} page */
export const away = (page) => page.mouse.move(5, 5);
/** The mouse, moved onto el, where it’s read and not a control. @param {Locator} el */
export async function pointOn(el) {
  const box = /** @type {{ x: number, y: number }} */ (await el.boundingBox());
  await el.page().mouse.move(box.x + 80, box.y + 12, { steps: 3 });
  await frames(el.page());
}

export const topOf = (/** @type {Locator} */ el) => el.evaluate((n) => n.getBoundingClientRect().top);
/**
 * Scrolls what el scrolls in until el’s top is at y on the screen. More than once: what comes into view draws at its
 * real size. @param {Locator} el @param {number} y
 */
export async function scrollTo(el, y) {
  await expect(async () => {
    await el.evaluate((n, at) => {
      let box = n.parentElement;
      while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
      (box ?? document.documentElement).scrollTop += n.getBoundingClientRect().top - at;
    }, y);
    await settled(el.page());
    expect(Math.abs((await topOf(el)) - y)).toBeLessThan(2);
  }).toPass();
  await frames(el.page());
}

/**
 * el stays where it is on the screen through what act does. @param {Room} room @param {Locator} el @param {string} what
 * @param {() => unknown} act
 */
export async function staysThrough(room, el, what, act) {
  const was = await topOf(el);
  await act();
  await drawnNow(el.page(), room);
  expect.soft(Math.abs((await topOf(el)) - was), `${what}: how far it moved, in px`).toBeLessThan(2);
}

/**
 * Scrolls el to the middle of what shows of the review, which is what’s read with the mouse away: below the bar, in
 * the panel, or between a full screen’s header and its controls. @param {Locator} el
 */
export async function toMiddle(el) {
  const y = await el.evaluate((n) => {
    const full = n.closest('.rv-full');
    const panel = n.closest('.sp-body')?.getBoundingClientRect();
    const top = full?.querySelector(':scope > .block-head')?.getBoundingClientRect().bottom ?? panel?.top ?? 0;
    const bottom = full?.querySelector(':scope > .review-bar')?.getBoundingClientRect().top ?? panel?.bottom ?? innerHeight;
    return (top + bottom) / 2 - n.getBoundingClientRect().height / 2;
  });
  await scrollTo(el, y);
}
