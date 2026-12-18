// A picture that takes too long to draw holds the page once (designs/review-media-cases.md, “SVG and AVIF”): the next
// page that would draw it says so in its place, with its download link and Draw it anyway. A picture that draws in time,
// one never seen, and one whose note can’t be kept are drawn as before.
//
// How long a file takes to draw depends on the machine: Chromium with a GPU draws in 0.1 s what takes it seconds
// without one. So a slow picture here is one whose frame the page holds as it’s shown, as a picture drawn on the page’s
// own thread holds it (WebKit), for every file named slow-*.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { failOnPageErrors } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { mediaRoom } from './review-media.mjs';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const PICTURE = `<svg ${NS} width="800" height="600"><rect width="800" height="600" fill="rgb(0,0,255)"/></svg>`;
const SAID = '“The plan” takes too long to draw.';

/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-svg-slow');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/**
 * Holds the frame that first shows each slow picture on the screen for ms, where it’s painted, and asks for /holding as it starts, since a
 * held page can’t be asked. away: the page is hidden and shown again meanwhile, as when the person switches tabs.
 * @param {import('@playwright/test').Page} page @param {number} ms
 */
async function slowPictures(page, ms, away = false) {
  await page.route('**/holding', (r) => r.fulfill({ status: 204 }));
  await page.addInitScript(
    ([ms, away]) => {
      const held = new WeakSet();
      const look = () => {
        for (const img of /** @type {NodeListOf<HTMLImageElement>} */ (document.querySelectorAll('img.md-img[src*="slow-"]:not([data-held])'))) {
          const { top, bottom } = img.getBoundingClientRect();
          if (held.has(img) || !img.complete || !img.naturalWidth || bottom < 0 || top > innerHeight) continue;
          held.add(img);
          // After this frame’s layout, before its paint, as drawing it is.
          const drawing = new ResizeObserver(() => {
            drawing.disconnect();
            // Sent before the page holds: a held page sends nothing.
            const said = new XMLHttpRequest();
            said.open('GET', '/holding', false);
            said.send();
            const end = performance.now() + ms;
            while (performance.now() < end);
            if (away) for (const state of ['hidden', 'visible']) switched(state);
          });
          drawing.observe(img);
        }
        requestAnimationFrame(look);
      };
      const switched = (/** @type {string} */ state) => {
        Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
        Object.defineProperty(document, 'hidden', { value: state === 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      };
      requestAnimationFrame(look);
    },
    [ms, away],
  );
}

/**
 * Holds the page for ms as soon as a picture that isn’t slow is shown and loaded, before the frame that draws it: work
 * of the page’s own. @param {import('@playwright/test').Page} page @param {number} ms
 */
async function busyPage(page, ms) {
  await page.addInitScript((ms) => {
    const busy = () => {
      const end = performance.now() + ms;
      while (performance.now() < end);
    };
    new MutationObserver((records) => {
      for (const r of records) {
        const img = /** @type {HTMLImageElement} */ (r.target);
        if (!img.matches('img.md-img:not([data-held]):not([src*="slow-"])') || r.oldValue === null) continue;
        if (img.complete) busy();
        else img.addEventListener('load', busy, { once: true });
      }
    }).observe(document, { subtree: true, attributeFilter: ['data-held'], attributeOldValue: true });
  }, ms);
}

/** A room whose review shows this file, and the draft’s words after it. @param {string} title @param {string} name */
async function room(title, name, draft = `![The plan](${name})\n\nAfter it.`) {
  const r = m.room(title);
  await m.put(name, PICTURE);
  await r.send('show_block', draft, [name]);
  return r;
}
/** The picture once it’s on the screen and Postbox has timed it. @param {import('@playwright/test').Locator} block */
async function drawn(block) {
  const img = block.getByRole('img', { name: 'The plan' });
  await expect(img).toBeVisible({ timeout: 10_000 });
  await expect(img).toHaveAttribute('data-drawn', '', { timeout: 10_000 });
  return img;
}
/** The place of a picture that takes too long to draw. @param {import('@playwright/test').Locator} block */
const said = (block) => block.locator('.img-failed', { hasText: SAID });

test('#2219 a picture whose page was closed while it held the page says so at the next opening, with its link and Draw it anyway', async ({ context }) => {
  const r = await room('Closed', 'slow-plan.svg');
  const first = await context.newPage();
  await slowPictures(first, 60_000);
  const holding = first.waitForRequest('**/holding');
  await r.open(first);
  await holding;
  await first.close();

  const page = await context.newPage();
  const block = await r.open(page);
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(block, view).click();
    const words = said(block);
    await expect(words, view).toHaveText(`${SAID} Download slow-plan.svg Draw it anyway`);
    await expect(words.getByRole('link', { name: 'Download slow-plan.svg' })).toHaveAttribute('download', 'slow-plan.svg');
    await expect(words.getByRole('button', { name: 'Draw it anyway The plan' })).toBeVisible();
    await expect(block.getByRole('img', { name: 'The plan' })).toHaveCount(0);
  }
});

test('#2219 a picture that took too long to draw says so after a reload, and Draw it anyway draws it here, once', async ({ page }) => {
  await slowPictures(page, 2500);
  const r = await room('Slow', 'slow-plan.svg');
  await drawn(await r.open(page));
  await page.reload();
  const block = await r.open(page);
  const words = said(block);
  await expect(words).toBeVisible();
  const comments = block.getByText('No comments yet');
  const below = await comments.boundingBox();

  await words.getByRole('button', { name: 'Draw it anyway The plan' }).click();
  const img = await drawn(block);
  await expect(img, 'focus stays where the button was').toBeFocused();
  expect((await comments.boundingBox())?.y, 'the block’s controls stay below the draft').toBeGreaterThan(below?.y ?? 0);
  r.comment(1);
  await expect(block.getByText('Is this the final run?')).toBeVisible();
  await expect(block.getByRole('img', { name: 'The plan' }), 'drawn again with the block, it stays a picture').toBeVisible();
  await expect(said(block)).toHaveCount(0);

  await page.reload();
  await expect(said(await r.open(page)), 'slow again, so the next page says so again').toBeVisible();
});

test('#2219 a picture that draws in time is drawn at the next opening, and holding it until it’s in view moves nothing', async ({ page }) => {
  // Where the draft’s words after the picture are, in the draft, while it’s held and once it’s drawn.
  await page.addInitScript(() => {
    /** @type {any} */ (window).after = [];
    new MutationObserver((records) => {
      for (const { target } of records) {
        const img = /** @type {HTMLImageElement} */ (target);
        const words = [...(img.closest('.md') ?? document).querySelectorAll('p')].find((p) => p.textContent === 'After it.');
        if (words) /** @type {any} */ (window).after.push(words.offsetTop);
      }
    }).observe(document, { subtree: true, attributeFilter: ['data-held', 'data-drawn'] });
  });
  const r = await room('Quick', 'plan.svg');
  const block = await r.open(page);
  await drawn(block);
  const after = await page.evaluate(() => /** @type {any} */ (window).after);
  expect(after.length, 'seen held, shown and drawn').toBeGreaterThanOrEqual(3);
  expect(new Set(after).size, 'the words after it didn’t move').toBe(1);
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture shown while the page is busy with other work is drawn at the next opening; a slow one still isn’t', async ({ page }) => {
  await busyPage(page, 2500);
  await slowPictures(page, 2500);
  const r = m.room('Busy');
  await m.put('plan.svg', PICTURE);
  await m.put('slow-plan.svg', PICTURE);
  // Far apart, so each is drawn in a frame of its own: a frame both are drawn in is held against both.
  const lines = 'A line.\n\n'.repeat(120);
  await r.send('show_block', `![The plan](plan.svg)\n\n${lines}![The slow plan](slow-plan.svg)\n\nAfter it.`, ['plan.svg', 'slow-plan.svg']);
  const block = await r.open(page);
  const into = (/** @type {string} */ name) => block.getByRole('img', { name, includeHidden: true }).evaluate((img) => img.scrollIntoView({ block: 'center' }));
  await into('The plan');
  await drawn(block);
  await into('The slow plan');
  await expect(block.getByRole('img', { name: 'The slow plan' })).toHaveAttribute('data-drawn', '', { timeout: 15_000 });
  await page.reload();
  const again = await r.open(page);
  await expect(again.locator('.img-failed', { hasText: '“The slow plan” takes too long to draw.' })).toBeAttached();
  await again.getByRole('img', { name: 'The plan', includeHidden: true }).evaluate((img) => img.scrollIntoView({ block: 'center' }));
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture whose page was hidden while it drew isn’t held against it', async ({ page }) => {
  await slowPictures(page, 2500, true);
  const r = await room('Away', 'slow-plan.svg');
  await drawn(await r.open(page));
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture still loading when its page is lost is drawn at the next opening', async ({ context }) => {
  const r = await room('Loading', 'plan.svg');
  const first = await context.newPage();
  /** @type {() => void} */
  let asked = () => {};
  const loading = new Promise((done) => {
    asked = () => done(undefined);
  });
  // Its file never comes, and the page ends with no pagehide, as a tab the browser discards does.
  await first.route('**/files/plan.svg*', () => asked());
  await first.addInitScript(() => addEventListener('pagehide', (e) => e.stopImmediatePropagation(), true));
  await r.open(first);
  await loading;
  await expect(first.locator('img.md-img')).toHaveCount(1);
  await first.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await first.close();

  const page = await context.newPage();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture never scrolled to before its page closed is drawn when it’s scrolled to', async ({ context }) => {
  const lines = 'A line.\n\n'.repeat(120);
  const r = await room('Below', 'plan.svg', `${lines}![The plan](plan.svg)\n\nAfter it.\n\n${lines}`);
  const first = await context.newPage();
  const block = await r.open(first);
  await first.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(block.locator('img.md-img'), 'out of view, so out of sight').toHaveAttribute('data-held', '');
  await first.close();

  const page = await context.newPage();
  const again = await r.open(page);
  await again.getByText('After it.').scrollIntoViewIfNeeded();
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a picture from Postbox’s media that took too long, then draws in time, is drawn once Draw it anyway is pressed, and after', async ({ context }) => {
  const file = join(m.app.root, 'data', 'media', 'slow-plan.svg');
  await writeFile(file, PICTURE);
  const r = m.room('Media');
  await r.send('show_block', `![The plan](${m.app.origin}/media/slow-plan.svg)\n\nAfter it.`, []);
  const first = await context.newPage();
  await slowPictures(first, 2500);
  await drawn(await r.open(first));
  await first.close();

  const page = await context.newPage();
  const block = await r.open(page);
  await expect(said(block)).toHaveText(`${SAID} Download slow-plan.svg Draw it anyway`);
  await said(block).getByRole('button', { name: 'Draw it anyway The plan' }).click();
  await drawn(block);
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 with Postbox’s notes of pictures refused by storage, a picture is drawn as before', async ({ page }) => {
  await page.addInitScript(() => {
    // Only these notes: the rest of the page keeps its own.
    const set = Storage.prototype.setItem;
    const get = Storage.prototype.getItem;
    const refused = (/** @type {string} */ key) => key.startsWith('pb-drawing:');
    Storage.prototype.setItem = function (key, value) {
      if (refused(key)) throw new DOMException('Refused', 'QuotaExceededError');
      set.call(this, key, value);
    };
    Storage.prototype.getItem = function (key) {
      if (refused(key)) throw new DOMException('Refused', 'SecurityError');
      return get.call(this, key);
    };
  });
  const r = await room('Refused', 'plan.svg');
  await drawn(await r.open(page));
});
