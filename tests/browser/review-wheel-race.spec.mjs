// An agent’s update that lands while the person is still scrolling a review keeps their place, and every bit of their
// scroll (designs/review-experience.md, “Revisions don’t move the person”; #2243): by wheel turns, by arrow keys, and
// by a touch or a mouse gesture, whose scroll is on its way across frames as the block is drawn anew.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { arrowUp, drag, expectMovedBy, lineAbove, linesOf, movesSince, openScrolled, pointAt, reply, scrolled } from './review-wheel.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-wheel-race');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);
test.use({ hasTouch: true });

/** How far up the person scrolls at most, so the reply grows only threads above all of it. */
const MOST = 1200;
/** How long the person goes on scrolling for the reply to show, at most. */
const WAIT = 5000;

/** @param {import('@playwright/test').Page} page */
const nextFrame = (page) => page.evaluate(() => new Promise((ok) => requestAnimationFrame(ok)));

/**
 * Small steps, one a frame, with the reply sent after the second, until it shows and three steps past it: so the block
 * is drawn anew among them however late the server’s events are. Returns how many steps.
 * @param {import('@playwright/test').Page} page @param {any} r @param {number} above @param {() => Promise<void>} step
 * @param {number} most  steps
 */
async function stepping(page, r, above, step, most) {
  const replied = r.block.getByText('Noted, thanks.');
  const until = Date.now() + WAIT;
  let steps = 0;
  for (; steps < 2; steps++) await step();
  expect(await reply(r, above), `threads above line ${above}`).toBeGreaterThan(0);
  while ((await replied.count()) === 0 && steps < most - 3 && Date.now() < until) {
    await step();
    await nextFrame(page);
    steps++;
  }
  await expect(replied, 'the reply landed during the scroll').not.toHaveCount(0);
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
    await arrowUp(page);
    await settled(page);
    const one = Math.max(...(await movesSince(r.block, was)));
    expect(one, 'an ArrowUp scrolls').toBeGreaterThan(10);
    const steps = await stepping(page, r, above, () => arrowUp(page), Math.floor(MOST / one) - 1);
    return { least: one * (steps + 1), most: one * (steps + 1) };
  },
  /** A 600 px touch drag, without a fling. */
  'a touch drag': (/** @type {any} */ o) => gesture(o),
};

/**
 * A 600 px touch drag, first alone to see how far it moves the view, then again with the reply sent once it has
 * moved 100 px of the way, so the block is drawn anew while the rest of it is on its way.
 * @param {any} o
 */
async function gesture({ page, r, above, was, at, more = '' }) {
  const scroll = () => drag(page, at, 600);
  await scroll();
  await settled(page);
  const one = Math.max(...(await movesSince(r.block, was)));
  expect(one, 'a drag scrolls').toBeGreaterThan(400);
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
  expect(await reply(r, above, more), `threads above line ${above}`).toBeGreaterThan(0);
  let over = false;
  const done = going.then(() => (over = true));
  await expect(r.block.getByText('Noted, thanks.'), 'the reply').not.toHaveCount(0);
  expect(over, 'the reply landed during the gesture').toBe(false);
  await done;
  // A drag’s first few pixels, before the browser takes it for a scroll, differ a little from one to the next.
  return { least: 2 * one - 8, most: 2 * one + 8 };
}

for (const [where, view, input] of /** @type {const} */ ([
  ['in the conversation', 'Preview', 'wheel turns'],
  ['in a topic thread', 'Lines', 'wheel turns'],
  ['full screen', 'Lines', 'wheel turns'],
  ['in the conversation', 'Preview', 'arrow keys'],
  ['full screen', 'Lines', 'arrow keys'],
  ['full screen', 'Lines', 'a touch drag'],
]))
  test(`${where}, in ${view}, an agent’s reply that lands during ${input} keeps the place, and all of the scroll`, async ({ page }) => {
    const r = await openScrolled(page, room, `Race, ${input}, ${where}, ${view}`, where, view, { drawn: true });
    const at = await pointAt(page, r.block);
    const was = await linesOf(r.block);
    // The reply grows only threads above all the person will scroll past, so what they read moves by their scroll
    // alone.
    const above = await lineAbove(r.block, MOST + 300);
    const { least, most } = await INPUTS[input]({ page, r, above, was, at });
    await synced(page, room.app);
    await expect(r.block.getByText('Noted, thanks.'), 'the reply').not.toHaveCount(0);
    await scrolled(page, r.block);
    expectMovedBy(await movesSince(r.block, was), least, most, input);
  });

test('full screen, a touch gesture keeps all of its scroll through a revision that moves the review', async ({ page }) => {
  // Another review comes after it, so the revision moves it to the end of the conversation: at once, the box would go
  // with it, and with that the rest of the gesture.
  const r = await openScrolled(page, room, 'Moves, touch', 'full screen', 'Lines', { drawn: true, followed: true });
  const at = await pointAt(page, r.block);
  const was = await linesOf(r.block);
  const above = await lineAbove(r.block, MOST + 300);
  const { least, most } = await gesture({ page, r, above, was, at, more: 'One more thing.' });
  await synced(page, room.app);
  await scrolled(page, r.block);
  expectMovedBy(await movesSince(r.block, was), least, most, `two touch gestures`);
});
