// An agent’s update that lands while the person is still scrolling a review keeps their place, and every bit of their
// scroll (designs/review-experience.md, “Revisions don’t move the person”; #2243): by wheel turns, by arrow keys, and
// by a touch or a mouse gesture, whose scroll is on its way across frames as the block is drawn anew.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { expectMovedBy, lineAbove, linesOf, movesSince, openScrolled, PLACES, pointAt, reply } from './review-wheel.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-wheel-race');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** How far up the person scrolls at most, so the reply grows only threads above all of it. */
const MOST = 1200;
/** How long the person goes on scrolling for the reply to show, at most. */
const WAIT = 5000;

/** @param {import('@playwright/test').Page} page */
const nextFrame = (page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));

/**
 * Small steps, one a frame, with the reply sent after the second, until it shows and three steps past it: so the block
 * is drawn anew among them however late the server’s events are. Full screen, it’s drawn only once the steps are over: the box they
 * scroll would go with it. Returns how many steps.
 * @param {import('@playwright/test').Page} page @param {any} r @param {number} above @param {() => Promise<void>} step
 * @param {number} most  steps
 */
async function stepping(page, r, above, step, most) {
  const replied = r.block.getByText('Noted, thanks.');
  const until = Date.now() + WAIT;
  let steps = 0;
  for (; steps < 2; steps++) await step();
  expect(reply(r, above), `threads above line ${above}`).toBeGreaterThan(0);
  while ((await replied.count()) === 0 && steps < most - 3 && Date.now() < until) {
    await step();
    await nextFrame(page);
    steps++;
  }
  if (await r.block.locator('.rv-full').count()) await expect(replied, 'the reply waits for the scroll').toHaveCount(0);
  else await expect(replied, 'the reply landed during the scroll').not.toHaveCount(0);
  for (let i = 0; i < 3; i++, steps++) await step();
  return steps;
}

/** Each way the person scrolls up, as it races the reply: how far it should move what they read. */
const INPUTS = {
  /** 20 px wheel turns, as a trackpad sends them. */
  'wheel turns': async (/** @type {any} */ { page, r, above }) => {
    const steps = await stepping(page, r, above, () => page.mouse.wheel(0, -20), MOST / 20);
    return { least: 20 * steps, most: 20 * steps };
  },
  /** ArrowUp, with focus on the review’s full-screen button, which arrows don’t move: each key’s scroll is animated. */
  'arrow keys': async (/** @type {any} */ { page, r, above, was }) => {
    await r.block.locator('.rv-full-btn').evaluate((/** @type {HTMLElement} */ b) => b.focus({ preventScroll: true }));
    // Its scroll is animated, and can start later than two still frames: one is measured once the browser says it ended.
    const ended = await page.evaluateHandle(() => ({ scroll: new Promise((ok) => addEventListener('scrollend', ok, { capture: true, once: true })) }));
    await page.keyboard.press('ArrowUp');
    await ended.evaluate((e) => e.scroll.then(() => {}));
    await settled(page);
    const one = Math.max(...(await movesSince(r.block, was)));
    expect(one, 'an ArrowUp scrolls').toBeGreaterThan(10);
    const steps = await stepping(page, r, above, () => page.keyboard.press('ArrowUp'), Math.floor(MOST / one) - 1);
    return { least: one * (steps + 1), most: one * (steps + 1) };
  },
  /** A 600 px touch drag, without a fling. */
  'a touch drag': (/** @type {any} */ o) => gesture(o, 'touch'),
  /** A 600 px mouse scroll gesture, without a fling. */
  'a mouse gesture': (/** @type {any} */ o) => gesture(o, 'mouse'),
};

/**
 * A 600 px scroll gesture up, first alone to see how far it moves the view, then again with the reply sent once it has
 * moved 100 px of the way, so the block is drawn anew while the rest of it is on its way.
 * @param {any} o @param {'touch' | 'mouse'} source
 */
async function gesture({ page, r, above, was, at }, source) {
  const cdp = await page.context().newCDPSession(page);
  const scroll = () =>
    cdp.send('Input.synthesizeScrollGesture', { x: at.x, y: at.y, yDistance: 600, speed: 600, gestureSourceType: source, preventFling: true });
  await scroll();
  await settled(page);
  const one = Math.max(...(await movesSince(r.block, was)));
  expect(one, `a ${source} gesture scrolls`).toBeGreaterThan(400);
  const before = await linesOf(r.block);
  const key = Object.keys(before.at).find((k) => before.at[k] >= before.top) ?? '';
  const going = scroll();
  await page.waitForFunction(
    ({ key, top }) => {
      const el = [...document.querySelectorAll('.rv-preview .md [data-sl], .rv-doc .g-mark[data-line]')].find(
        (e) => /** @type {HTMLElement} */ (e.dataset.sl ?? `line ${/** @type {HTMLElement} */ (e).dataset.line}`) === key,
      );
      return el && el.getBoundingClientRect().top - top > 100;
    },
    { key, top: before.at[key] },
  );
  expect(reply(r, above), `threads above line ${above}`).toBeGreaterThan(0);
  let over = false;
  const done = going.then(() => (over = true));
  if (!(await r.block.locator('.rv-full').count())) {
    await expect(r.block.getByText('Noted, thanks.'), 'the reply').not.toHaveCount(0);
    expect(over, 'the reply landed during the gesture').toBe(false);
  }
  await done;
  // The browser’s own gestures differ by a few pixels from one to the next.
  return { least: 2 * one - 8, most: 2 * one + 8 };
}

for (const where of PLACES)
  for (const view of ['Lines', 'Preview'])
    for (const [input, scroll] of Object.entries(INPUTS))
      test(`${where}, in ${view}, an agent’s reply that lands during ${input} keeps the place, and all of the scroll`, async ({ page }) => {
        const r = await openScrolled(page, room, `Race, ${input}, ${where}, ${view}`, where, view, { drawn: true });
        const at = await pointAt(page, r.block);
        const was = await linesOf(r.block);
        // The reply grows only threads above all the person will scroll past, so what they read moves by their scroll
        // alone.
        const above = await lineAbove(r.block, MOST + 300);
        const { least, most } = await scroll({ page, r, above, was, at });
        await synced(page, room.app);
        await expect(r.block.getByText('Noted, thanks.'), 'the reply').not.toHaveCount(0);
        await settled(page);
        expectMovedBy(await movesSince(r.block, was), least, most, input);
      });
