// The slow-picture safeguard at its edges (designs/review-media-cases.md, “SVG and AVIF”, 3.28–3.31): what counts
// against a picture and what doesn’t, when a note is kept as a page leaves, and the pictures it covers beyond a
// review’s own: one that isn’t an SVG, a moving one held still, and an image block’s.

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { mediaRoom } from './review-media.mjs';
import { busyPage, drawn, keptFromScreen, NS, PICTURE, PNG, room, said, shown, slowPictures } from './review-svg-slow.mjs';

/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-svg-slow-cases');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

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

test('#2219 a picture whose page was hidden while it drew is timed again once it’s seen: the time away isn’t held against it', async ({ page }) => {
  await slowPictures(page, 2500);
  const r = await room(m, 'Away', 'away-plan.svg');
  await drawn(await r.open(page));
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a slow picture whose page was hidden while it drew is timed again once it’s seen, and still held', async ({ page }) => {
  await slowPictures(page, 2500, true);
  const r = await room(m, 'Away and slow', 'slow-plan.svg');
  await drawn(await r.open(page));
  await page.reload();
  await expect(said(await r.open(page))).toBeVisible();
});

test('#2219 a picture still loading when its page is lost is drawn at the next opening', async ({ context }) => {
  const r = await room(m, 'Loading', 'plan.svg');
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

test('#2219 a picture that isn’t an SVG is drawn as before, however long it takes', async ({ page }) => {
  await slowPictures(page, 2500);
  const r = m.room('Not an SVG');
  await m.put('slow-plan.png', PNG);
  await r.send('show_block', '![The plan](slow-plan.png)\n\nAfter it.', ['slow-plan.png']);
  const holding = page.waitForRequest('**/holding');
  await r.open(page);
  await holding;
  await page.reload();
  const block = await r.open(page);
  await expect(block.getByRole('img', { name: 'The plan' })).toBeVisible();
  await expect(said(block)).toHaveCount(0);
});

test('#2219 a page left before its picture reached the screen keeps the note only once it waited 2 s for it', async ({ context }) => {
  for (const [title, waited] of /** @type {const} */ ([
    ['Left at once', false],
    ['Left after a wait', true],
  ])) {
    const r = await room(m, title, 'plan.svg');
    const first = await context.newPage();
    await keptFromScreen(first);
    await r.open(first);
    await shown(first, waited ? 2100 : 0);
    await first.close();

    const page = await context.newPage();
    const block = await r.open(page);
    if (waited) await expect(said(block), title).toBeVisible();
    else await drawn(block);
    await page.close();
  }
});

test('#2219 a picture this page is still drawing stays a picture as its block is drawn again, and Draw it anyway leaves the earlier note', async ({
  context,
}) => {
  const r = await room(m, 'Still drawing', 'plan.svg');
  // A note kept by a page that waited on the picture.
  const first = await context.newPage();
  await keptFromScreen(first);
  const drawing = await r.open(first);
  await shown(first);
  r.comment(1);
  await expect(drawing.getByText('Is this the final run?')).toBeVisible();
  await expect(said(drawing), 'drawing it here, so not said here').toHaveCount(0);
  await shown(first, 2100);
  await first.close();

  const second = await context.newPage();
  await keptFromScreen(second);
  const block = await r.open(second);
  await said(block).getByRole('button', { name: 'Draw it anyway The plan' }).click();
  await shown(second);
  r.comment(1);
  await expect(block.getByText('Is this the final run?')).toHaveCount(2);
  await expect(said(block), 'drawn anyway here, so not said again').toHaveCount(0);
  await second.close();

  const page = await context.newPage();
  await expect(said(await r.open(page)), 'pressing writes no note of its own, so leaving keeps the earlier one').toBeVisible();
});

test('#2219 with reduced motion, a moving picture whose first frame took too long says so, and Draw it anyway holds it still', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Drawing a slow picture’s first frame takes 2.5 s.
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage = function (/** @type {any[]} */ ...args) {
      if (args[0] instanceof HTMLImageElement && args[0].src.includes('slow-')) {
        const end = performance.now() + 2500;
        while (performance.now() < end);
      }
      return /** @type {any} */ (draw).apply(this, args);
    };
  });
  const moving = `<svg ${NS} width="80" height="40"><rect width="100%" height="100%" fill="rgb(255,0,0)"><animate attributeName="fill" values="rgb(255,0,0);rgb(0,0,255)" calcMode="discrete" dur="0.4s" repeatCount="indefinite"/></rect></svg>`;
  const r = m.room('Moving');
  await m.put('slow-moving.svg', moving);
  await r.send('show_block', '![The plan](slow-moving.svg)\n\nAfter it.', ['slow-moving.svg']);
  const block = await r.open(page);
  await expect(block.getByRole('button', { name: 'Play The plan' })).toBeVisible();
  await expect(block.locator('.md-still canvas')).toBeVisible();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith('pb-drawing:')))).toBe(true);
  await page.reload();
  const again = await r.open(page);
  await again.getByRole('button', { name: 'Draw it anyway The plan' }).click();
  await expect(again.getByRole('button', { name: 'Play The plan' }), 'held still, with focus on Play').toBeFocused();
});

/** Opens a conversation that has no review. @param {import('@playwright/test').Page} page @param {string} threadId */
async function opened(page, threadId) {
  await page.goto(`${m.app.origin}/#/t/${threadId}`);
  await synced(page, m.app);
}

test('#2219 an image block’s SVG whose page was closed while it held the page says so at the next opening', async ({ context }) => {
  const file = join(m.app.root, 'data', 'media', 'slow-block.svg');
  await writeFile(file, PICTURE);
  const r = m.room('Image block');
  const [se] = arrange.sessionsIn(m.app.rt, r.t.id);
  const block = { id: 'cover', type: 'image', version: 1, fallback: 'The cover', src: `${m.app.origin}/media/slow-block.svg`, alt: 'The cover' };
  const shown = await m.app.rt.toolsFor(se.id).show_block({ block }, {});
  expect(shown.ok, shown.message).toBe(true);
  const first = await context.newPage();
  await slowPictures(first, 60_000);
  const holding = first.waitForRequest('**/holding');
  await opened(first, r.t.id);
  await holding;
  await first.close();

  const page = await context.newPage();
  await opened(page, r.t.id);
  const words = page.locator('.img-block .img-failed');
  await expect(words).toHaveText('“The cover” takes too long to draw. Download slow-block.svg Draw it anyway');
  await words.getByRole('button', { name: 'Draw it anyway The cover' }).click();
  await expect(page.locator('.img-block').getByRole('img', { name: 'The cover' })).toHaveAttribute('data-drawn', '', { timeout: 10_000 });
});

test('#2219 an SVG with only a viewBox is shown, though a browser gives it no natural size', async ({ page }) => {
  // Chromium and WebKit give one 300 × 150; a browser that gives none must still show it.
  await page.addInitScript(() => {
    for (const side of ['naturalWidth', 'naturalHeight']) {
      const own = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, side));
      Object.defineProperty(HTMLImageElement.prototype, side, {
        get() {
          return this.src.includes('viewbox-') ? 0 : own.get?.call(this);
        },
      });
    }
  });
  const r = m.room('Only a viewBox');
  await m.put('viewbox-plan.svg', `<svg ${NS} viewBox="0 0 40 20"><rect width="40" height="20" fill="rgb(0,0,255)"/></svg>`);
  await r.send('show_block', '![The plan](viewbox-plan.svg)\n\nAfter it.', ['viewbox-plan.svg']);
  await drawn(await r.open(page));
});

test('#2219 a picture drawn beside a heavy diagram isn’t held for the diagram’s time', async ({ page }) => {
  // Measured 18 December 2026: the picture reached the screen in 17 to 72 ms, the diagram in its own frame.
  const nodes = Array.from({ length: 400 }, (_, i) => `  n${i}[Step ${i}] --> n${(i * 7 + 3) % 400}`).join('\n');
  const r = m.room('Beside a diagram');
  await m.put('plan.svg', PICTURE);
  await r.send('show_block', `![The plan](plan.svg)\n\n\`\`\`mermaid\nflowchart TD\n${nodes}\n\`\`\`\n\nAfter it.`, ['plan.svg']);
  const block = await r.open(page);
  await drawn(block);
  await expect(block.locator('figure.diagram iframe')).toBeVisible({ timeout: 20_000 });
  await page.reload();
  const again = await r.open(page);
  await drawn(again);
  await expect(said(again)).toHaveCount(0);
});

test('#2219 a fast picture drawn in one slow frame with a slow one is drawn by the second opening, and the slow one is held', async ({ page }) => {
  await slowPictures(page, 2500);
  const r = m.room('Together');
  await m.put('plan.svg', PICTURE);
  await m.put('slow-plan.svg', PICTURE);
  await r.send('show_block', '![The plan](plan.svg) ![The slow plan](slow-plan.svg)\n\nAfter it.', ['plan.svg', 'slow-plan.svg']);
  const slowOne = (/** @type {import('@playwright/test').Locator} */ block) =>
    block.locator('.img-failed', { hasText: '“The slow plan” takes too long to draw.' });
  const both = async () => {
    const block = await r.open(page);
    await drawn(block);
    await expect(block.getByRole('img', { name: 'The slow plan' })).toHaveAttribute('data-drawn', '', { timeout: 10_000 });
    return block;
  };
  await both();
  await page.reload();
  // Either could be the slow one, so each is drawn in a frame of its own.
  await both();
  await page.reload();
  const third = await r.open(page);
  await drawn(third);
  await expect(slowOne(third)).toBeVisible();
  await expect(said(third)).toHaveCount(0);
});
