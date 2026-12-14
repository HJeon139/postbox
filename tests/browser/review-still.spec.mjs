// A moving picture in a review when the person asks for reduced motion (#2219; designs/intent.md, “Reduced motion stops
// every animation”): its first frame, which holds still, with Play under it. Without, it plays as the browser plays it.

import { expect, test } from '@playwright/test';
import { crc32 } from '../../server/crc32.mjs';
import * as arrange from '../arrange.mjs';
import { png } from '../png.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { mediaRoom } from './review-media.mjs';

const u16 = (...ns) => Buffer.concat(ns.map((n) => Buffer.from([n & 255, n >> 8])));
/** A GIF of 80 × 40 px that turns from red to blue and back ten times a second, with pad bytes of comment, on a screen of this size. */
function gif(pad = 0, width = 80, height = 40) {
  const frame = (color) => {
    // Each pixel as a 3-bit code of its color, cleared before the table grows: 2-bit codes, so a clear every two pixels.
    const codes = [];
    for (let i = 0; i < 80 * 40; i++) codes.push(...(i % 2 ? [] : [4]), color);
    codes.push(5);
    const bytes = [];
    let bits = 0;
    let n = 0;
    for (const c of codes) {
      bits |= c << n;
      n += 3;
      while (n >= 8) {
        bytes.push(bits & 255);
        bits >>= 8;
        n -= 8;
      }
    }
    if (n) bytes.push(bits & 255);
    const blocks = [];
    for (let at = 0; at < bytes.length; at += 255) blocks.push(Buffer.from([Math.min(255, bytes.length - at), ...bytes.slice(at, at + 255)]));
    return Buffer.concat([Buffer.from([0x21, 0xf9, 4, 4, 10, 0, 0, 0, 0x2c]), u16(0, 0, 80, 40), Buffer.from([0, 2]), ...blocks, Buffer.from([0])]);
  };
  const comment = Buffer.concat([
    Buffer.from([0x21, 0xfe]),
    ...Array.from({ length: Math.ceil(pad / 256) }, () => Buffer.concat([Buffer.from([255]), Buffer.alloc(255, 65)])),
    Buffer.from([0]),
  ]);
  const loop = Buffer.concat([Buffer.from([0x21, 0xff, 11]), Buffer.from('NETSCAPE2.0'), Buffer.from([3, 1, 0, 0, 0])]);
  const colors = Buffer.from([255, 0, 0, 0, 0, 255, 0, 0, 0, 0, 0, 0]);
  return Buffer.concat([Buffer.from('GIF89a'), u16(width, height), Buffer.from([0x91, 0, 0]), colors, loop, frame(0), frame(1), comment, Buffer.from([0x3b])]);
}

/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-still');
  await m.put('run.gif', gif(12_000_000));
  await m.put('still.png', png(60, 40));
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/** The color at a canvas’s middle, as the page drew it. @param {import('@playwright/test').Locator} canvas */
const middle = (canvas) =>
  canvas.evaluate((/** @type {HTMLCanvasElement} */ c) => [
    .../** @type {CanvasRenderingContext2D} */ (c.getContext('2d')).getImageData(c.width / 2, c.height / 2, 1, 1).data,
  ]);
const shot = async (/** @type {import('@playwright/test').Locator} */ el) => (await el.screenshot({ animations: 'allow' })).toString('base64');
/** How many pictures a spot of the screen shows over 700 ms: 1 for what’s still. @param {import('@playwright/test').Page} _page @param {import('@playwright/test').Locator} el */
async function onScreen(_page, el) {
  const seen = new Set();
  const until = Date.now() + 700;
  while (Date.now() < until) seen.add(await shot(el));
  return seen.size;
}
/**
 * Waits until a spot of the screen has shown two pictures. Over a set time, each screenshot could fall on the same color
 * of a GIF that plays: four did on CI, 160 to 260 ms apart, with a GIF that repeats each 200. So each wait here differs.
 * @param {import('@playwright/test').Locator} el
 */
async function plays(el) {
  const seen = new Set();
  await expect.poll(async () => seen.add(await shot(el)).size, { message: 'it plays', intervals: [10, 40, 70, 100, 130] }).toBeGreaterThan(1);
}
const DRAFT = '![The run](run.gif)\n\nAfter it.\n\n![A still](still.png)';

test('#2219 a 12 MB GIF shows, and plays as the browser plays it', async ({ page }) => {
  const r = m.room('Plays');
  await r.send('show_block', DRAFT, ['run.gif', 'still.png']);
  expect(r.itemOf().files[0]).toMatchObject({ type: 'image/gif', width: 80, height: 40, moves: true });
  const block = await r.open(page);
  const img = block.getByRole('img', { name: 'The run' });
  await expect.poll(() => img.evaluate((i) => i.naturalWidth)).toBe(80);
  await expect(block.getByRole('button', { name: /Play/ })).toHaveCount(0);
  await plays(img);
});

test('#2219 with reduced motion, a GIF is a still of its first frame that Play starts and Stop ends, in Preview and Lines; a picture that doesn’t move has no button', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const r = m.room('Held still');
  await r.send('show_block', DRAFT, ['run.gif', 'still.png']);
  const block = await r.open(page);
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(block, view).click();
    const still = block.locator('.md-still canvas');
    await expect.poll(() => middle(still), { message: 'red, its first frame' }).toEqual([255, 0, 0, 255]);
    await expect(block.getByRole('img', { name: 'The run' })).toHaveCount(1);
    await expect(block.getByRole('button', { name: /Play/ })).toHaveCount(1);
    expect(await onScreen(page, still)).toBe(1);
    const before = await still.boundingBox();
    await block.getByRole('button', { name: 'Play The run' }).click();
    const img = block.locator('.md-still img');
    await expect(img).toBeVisible();
    expect(await img.boundingBox(), 'nothing moves').toEqual(before);
    await plays(img);
    const stop = block.getByRole('button', { name: 'Stop The run' });
    await expect(stop).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(still).toBeVisible();
    expect(await onScreen(page, still)).toBe(1);
  }
});

test('#2219 with reduced motion, one the person plays goes on as another agent comments, and a click on the still in Preview picks its line', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const r = m.room('Goes on');
  await r.send('show_block', DRAFT, ['run.gif', 'still.png']);
  const block = await r.open(page);
  await block.getByRole('button', { name: 'Play The run' }).click();
  await r.comment(3);
  await synced(page, m.app);
  await expect(block.locator('[data-thread="critic-1"]')).toHaveCount(1);
  await expect(block.getByRole('button', { name: 'Stop The run' })).toHaveCount(1);
  await expect(block.locator('.md-still img')).toBeVisible();
  await block.getByRole('button', { name: 'Stop The run' }).click();
  await block.locator('.md-still canvas').click();
  await expect(viewRadio(block, 'Lines')).toBeChecked();
  await expect(block.locator('textarea')).toHaveCount(1);
});

test('#2219 with reduced motion, a GIF and an animated PNG are held still whether Postbox looked at them or they’re from before it did', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const r = m.room('From before');
  const whole = png(60, 40);
  const acTL = Buffer.concat([Buffer.from([0, 0, 0, 8]), Buffer.from('acTL'), Buffer.from([0, 0, 0, 1, 0, 0, 0, 0]), Buffer.from([0, 0, 0, 0])]);
  acTL.writeUInt32BE(crc32(acTL.subarray(4, 16)), 16);
  await m.put('moving.png', Buffer.concat([whole.subarray(0, 33), acTL, whole.subarray(33)]));
  await r.send('show_block', '![Old](old.gif)\n\n![Animated](moving.png)', ['moving.png']);
  const { sha256, size } = await m.app.rt.blobs.put(gif());
  const it = r.itemOf();
  const old = { name: 'old.gif', ref: null, sha256, size, type: 'image/gif', width: 80, height: 40 };
  arrange.setItem(m.app.rt, r.t.id, it.id, { files: [...it.files, old] });
  const block = await r.open(page);
  await expect(block.getByRole('button', { name: /^Play/ })).toHaveText(['Play', 'Play']);
  await expect.poll(() => middle(block.locator('.md-still canvas').first())).toEqual([255, 0, 0, 255]);
});

test('#2219 with reduced motion, Play on a GIF in a link only plays it, by mouse and by key', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const r = m.room('In a link');
  await r.send('show_block', `[![The run](run.gif)](${m.app.origin}/favicon.svg)`, ['run.gif']);
  const block = await r.open(page);
  await block.getByRole('button', { name: 'Play The run' }).click();
  await expect(block.locator('.md-still img')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(block.locator('.md-still canvas')).toBeVisible();
  expect(context.pages()).toHaveLength(1);
});

test('#2219 with reduced motion, a still is as wide as the picture it plays after the window widens, and is renamed with its alt text', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.setViewportSize({ width: 375, height: 800 });
  const r = m.room('Widened');
  await m.put('wide.gif', gif(0, 1600, 800));
  await r.send('show_block', '![](wide.gif)', ['wide.gif']);
  const block = await r.open(page);
  await expect(block.getByRole('img', { name: 'wide.gif' }), 'named by its file when its alt text is empty').toHaveCount(1);
  await page.setViewportSize({ width: 1280, height: 900 });
  const still = block.locator('.md-still canvas');
  await expect.poll(async () => (await still.boundingBox())?.width).toBeGreaterThan(800);
  const before = await still.boundingBox();
  await block.getByRole('button', { name: 'Play wide.gif' }).click();
  expect(await block.locator('.md-still img').boundingBox()).toEqual(before);
  await r.send('update_block', '![In new words](wide.gif)', ['wide.gif']);
  await synced(page, m.app);
  await expect(block.getByRole('button', { name: 'Stop In new words' })).toHaveCount(1);
  await expect(block.getByRole('img', { name: 'In new words' })).toHaveCount(1);
});

test('#2219 turning reduced motion on holds a GIF on the page still, and turning it off lets it play', async ({ page }) => {
  const r = m.room('Turned on and off');
  await r.send('show_block', DRAFT, ['run.gif', 'still.png']);
  const block = await r.open(page);
  await expect.poll(() => block.locator('img.md-img').count()).toBe(2);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect.poll(() => middle(block.locator('.md-still canvas'))).toEqual([255, 0, 0, 255]);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(block.locator('.md-still')).toHaveCount(0);
  await expect(block.getByRole('img', { name: 'The run' })).toBeVisible();
});

test('#2219 with reduced motion, focus stays on a still’s button when new bytes replace its picture, and goes to the words when it can’t load', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const r = m.room('Focus stays');
  await m.put('mine.gif', gif());
  await r.send('show_block', '![The run](mine.gif)', ['mine.gif']);
  const block = await r.open(page);
  await block.getByRole('button', { name: 'Play The run' }).click();
  await expect(block.getByRole('button', { name: 'Stop The run' })).toBeFocused();
  await m.put('mine.gif', gif(600));
  await r.send('update_block', '![The run](mine.gif)', ['mine.gif']);
  await synced(page, m.app);
  await expect(block.getByRole('button', { name: 'Play The run' })).toBeFocused();
  await block.locator('.md-still img').evaluate((img) => {
    img.dataset.again = ''; // it was asked for once more already
    img.dispatchEvent(new Event('error'));
  });
  await expect(block.locator('.img-failed')).toBeFocused();
});
