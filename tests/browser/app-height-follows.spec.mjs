// An app in a review that’s always taller than its window settles, where each height Postbox gave it made it taller
// without end (app/js/app-height.mjs). One that really is long, or gets longer, is still drawn whole.

import { expect, test } from '@playwright/test';
import { wheelInApp } from './app-pointer.mjs';
import { drag, frameSize, regionRoom } from './review-app-region-fixture.mjs';

const room = regionRoom('app-height-follows');
const FOLLOWS = '<main style="min-height:100vh;padding:12px;box-sizing:content-box">Covers its window, and a margin</main>';
/** The cap apps.mjs gives an app in the transcript. @param {import('@playwright/test').Page} page */
const capOf = (page) => page.evaluate(() => Math.round(Math.min(innerHeight * 0.8, 760)));
/** The app’s height, once it has been the same for a second: longer than either wait in app-height.mjs. */
async function settledHeight(block) {
  let last = { height: -1, at: 0 };
  await expect
    .poll(
      async () => {
        const { height } = await frameSize(block);
        if (height !== last.height) last = { height, at: Date.now() };
        return Date.now() - last.at;
      },
      { timeout: 15_000, message: 'the app’s height to hold still for a second' },
    )
    .toBeGreaterThan(1000);
  return last.height;
}

test('an app that follows its window settles at the height it has in the transcript, through a resize, a mark and a reload', async ({ page }) => {
  const { block } = await room.review(page, {}, FOLLOWS);
  expect(await settledHeight(block)).toBe(await capOf(page));
  await test.step('a narrower, shorter window', async () => {
    await page.setViewportSize({ width: 800, height: 640 });
    await expect.poll(async () => (await settledHeight(block)) - (await capOf(page))).toBe(0);
  });
  await test.step('a mark on it doesn’t move it', async () => {
    await block.getByRole('button', { name: 'Mark a part of the app' }).click();
    await drag(page, block, [0.2, 0.2], [0.5, 0.4]);
    await expect(block.getByRole('textbox', { name: /^Comment on region/ })).toBeFocused();
    expect(await settledHeight(block)).toBe(await capOf(page));
    await page.keyboard.press('Escape');
  });
  await test.step('the app’s own copy in the conversation, full screen and back, which measures every copy again', async () => {
    await page.getByRole('button', { name: 'Full screen', exact: true }).click();
    await page.getByRole('button', { name: 'Exit full screen', exact: true }).click();
    expect(await settledHeight(block)).toBe(await capOf(page));
  });
  await test.step('a reload', async () => {
    await page.reload();
    await expect(block.locator('iframe.app-iframe')).toHaveAttribute('data-sized', '1');
    expect(await settledHeight(block)).toBe(await capOf(page));
  });
});

for (const [what, code] of /** @type {const} */ ([
  ['a margin', FOLLOWS],
  ['a page below its hero', '<header style="height:100vh">Hero</header><div style="height:2880px">Below it</div>'],
]))
  test(`an app as tall as its window and ${what} never gets a frame past the cap, on a first load or a reload`, async ({ page }) => {
    // Every height the review’s frame is given, from the first.
    await page.addInitScript(() => {
      const given = [];
      Object.assign(window, { given });
      new MutationObserver((changes) => {
        for (const { target: f } of changes) if (f instanceof HTMLIFrameElement && f.closest('.rv-app')) given.push(parseFloat(f.style.height));
      }).observe(document, { subtree: true, attributes: true, attributeFilter: ['style'] });
    });
    const { block } = await room.review(page, {}, code);
    const tallest = () => page.evaluate(() => Math.round(Math.max(.../** @type {any} */ (window).given)));
    expect(await settledHeight(block)).toBe(await capOf(page));
    expect(await tallest()).toBe(await capOf(page));
    await page.reload();
    await expect(block.locator('iframe.app-iframe')).toHaveAttribute('data-sized', '1');
    expect(await settledHeight(block)).toBe(await capOf(page));
    expect(await tallest(), 'after the reload').toBe(await capOf(page));
  });

// A long app whose hero starts to follow its window, a step on each resize, four times on its own: Postbox gives it
// height after height, then waits and gives one more. The fifth step comes under a press, which holds the frame’s
// height until it ends; the app is measured at the cap only once the frame is there (#2728).
const STEPS = `<header id="hero" style="height:600px">Hero</header><div style="height:2880px">Below it</div>
<script>
let steps = 0;
const follow = () => {
  if (steps > 0 && hero.offsetHeight !== innerHeight) {
    steps--;
    hero.style.height = innerHeight + 'px';
  }
};
addEventListener('resize', follow);
window.go = (n) => { steps += n; follow(); };
</script>`;

/**
 * The fifth step under a press, and with `row` a row that comes in after it, still in the window the press holds.
 * @param {import('@playwright/test').Page} page @param {boolean} row
 */
async function followUnderPress(page, row) {
  const { block } = await room.review(page, {}, STEPS);
  const frame = block.locator('iframe.app-iframe');
  const app = block.frameLocator('iframe.app-iframe').locator('html');
  const whole = await settledHeight(block);
  expect(whole, 'a long app, drawn whole').toBeGreaterThan(await capOf(page));
  // Each new height the frame is given from here on.
  const given = await frame.evaluateHandle((f) => {
    const height = () => parseFloat(/** @type {HTMLElement} */ (f).style.height);
    const seen = /** @type {number[]} */ ([]);
    const start = height();
    new MutationObserver(() => {
      const h = height();
      if (h !== (seen.at(-1) ?? start)) seen.push(h);
    }).observe(f, { attributes: true, attributeFilter: ['style'] });
    return seen;
  });
  await page.locator('#composer-input').hover();
  await app.evaluate(() => /** @type {any} */ (window).go(4));
  // Three reports that grew by what the window gained, a wait, and the height after it.
  await page.waitForFunction((seen) => seen.length === 4, given, { polling: 'raf' });
  await page.mouse.down();
  await app.evaluate(async (_html, row) => {
    /** @type {HTMLElement} */ (document.getElementById('hero')).style.height = '100vh';
    if (!row) return;
    // Once that height is reported: a second report, in the window it had (#2728).
    for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
    const more = document.createElement('div');
    more.style.height = '40px';
    document.body.append(more);
  }, row);
  // The press ends on its own, after HOLD_MS (dom.mjs): much longer than ASK_MS (app-height.mjs).
  await expect.poll(async () => (await given.jsonValue()).length, { timeout: 10_000, message: 'a height once the press ends' }).toBeGreaterThan(4);
  expect(await settledHeight(block)).toBe(await capOf(page));
  expect((await given.jsonValue()).slice(4), 'every height given after the press').toEqual([await capOf(page)]);
  await page.mouse.up();
}

test('an app that follows its window under a press longer than Postbox’s wait to measure it gets the cap once the press ends', ({ page }) =>
  followUnderPress(page, false));

test('an app that follows its window under a press, and reports again during it, gets the cap once the press ends', ({ page }) => followUnderPress(page, true));

test('a long app is drawn whole, and stays whole as rows come in and a section opens', async ({ page }) => {
  const LONG = `<main style="padding:12px"><div style="height:1200px">Long</div><div id="rows"></div>
<details><summary>More</summary><div style="height:500px">Opened</div></details></main>
<script>
let n = 0;
const add = setInterval(() => {
  const row = document.createElement('p');
  row.style.cssText = 'height:40px;margin:0';
  document.getElementById('rows').append(row);
  if (++n === 30) clearInterval(add);
}, 60);
</script>`;
  const { block } = await room.review(page, {}, LONG);
  const app = block.frameLocator('iframe.app-iframe');
  const whole = () => app.locator('html').evaluate((html) => html.scrollHeight - innerHeight);
  await expect.poll(() => app.locator('#rows p').count()).toBe(30);
  expect(await settledHeight(block)).toBeGreaterThan(2400);
  expect(await whole()).toBe(0);
  await app.locator('details').evaluate((d) => {
    /** @type {HTMLDetailsElement} */ (d).open = true;
  });
  await expect.poll(whole).toBe(0);
  expect(await settledHeight(block)).toBeGreaterThan(2900);
});

test('a page with a hero and a list that gains rows holds still, scrolls inside its frame, and a mark there names what’s under it', async ({ page }) => {
  const bands = Array.from({ length: 12 }, (_v, i) => `<section id="band-${i}" style="height:200px">Band ${i}</section>`).join('');
  const { block, answer } = await room.review(
    page,
    {},
    `<header style="height:100vh">Hero</header>${bands}<div id="rows"></div>
<script>setInterval(() => document.getElementById('rows').append(Object.assign(document.createElement('p'), { textContent: 'Row' })), 700);</script>`,
  );
  expect(await settledHeight(block)).toBe(await capOf(page));
  const frame = block.locator('iframe.app-iframe');
  const app = block.frameLocator('iframe.app-iframe');
  await test.step('its frame isn’t sized again as four more rows come in', async () => {
    const sizes = await frame.evaluateHandle((f) => {
      const seen = [];
      new MutationObserver(() => seen.push(/** @type {HTMLElement} */ (f).style.height)).observe(f, { attributes: true, attributeFilter: ['style'] });
      return seen;
    });
    const rows = await app.locator('#rows p').count();
    await expect.poll(() => app.locator('#rows p').count()).toBeGreaterThan(rows + 3);
    expect(await sizes.jsonValue()).toEqual([]);
  });
  await test.step('the wheel scrolls it', async () => {
    await frame.scrollIntoViewIfNeeded();
    const box = await frame.boundingBox();
    if (!box) throw new Error('The app’s frame has no box.');
    await wheelInApp(page, frame, { x: box.x + box.width / 2, y: Math.max(box.y, 0) + 300 }, 1200);
    await expect.poll(() => app.locator('html').evaluate(() => scrollY)).toBe(1200);
  });
  await test.step('the agent gets the band under the mark, not what was there before the scroll', async () => {
    await block.getByRole('button', { name: 'Mark a part of the app' }).click();
    await drag(page, block, [0.2, 0.4], [0.4, 0.45]);
    const id = await app.locator('html').evaluate(() => document.elementFromPoint(innerWidth * 0.3, innerHeight * 0.425)?.id);
    expect(id).toMatch(/^band-\d+$/);
    await block.getByRole('textbox', { name: /^Comment on region/ }).fill('This band');
    await page.keyboard.press('Control+Enter');
    await block.getByRole('button', { name: 'Submit review', exact: true }).click();
    await expect.poll(() => answer()?.length).toBe(1);
    expect(JSON.stringify(answer()[0])).toContain(id);
  });
});
