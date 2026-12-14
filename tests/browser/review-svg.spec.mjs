// An SVG and an AVIF in a review (#2219, designs/review-media-cases.md, 3): drawn as pictures. An SVG can hold script and
// name things elsewhere, so it runs none of it, asks for nothing and follows no link, and its address downloads it.

import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { mediaRoom } from './review-media.mjs';

const NS = 'xmlns="http://www.w3.org/2000/svg"';
const RED = '<rect width="100%" height="100%" fill="rgb(255,0,0)"/>';
/** A character XML doesn’t allow, so no browser draws the file. */
const UNDRAWN = '<text>&#1;</text>';
const avif = (/** @type {string} */ name) => readFile(new URL(`../fixtures/avif/${name}`, import.meta.url));
/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-svg');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/** The color in the middle of a picture or a canvas, as it’s on the screen. @param {import('@playwright/test').Locator} el */
const middle = async (el) => {
  const shot = `data:image/png;base64,${(await el.screenshot({ animations: 'allow' })).toString('base64')}`;
  return el.page().evaluate(async (src) => {
    const img = Object.assign(new Image(), { src });
    await img.decode();
    const ctx = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
    ctx.drawImage(img, -img.width / 2, -img.height / 2);
    return [...ctx.getImageData(0, 0, 1, 1).data];
  }, shot);
};
const loaded = (/** @type {import('@playwright/test').Locator} */ img) =>
  expect.poll(() => img.evaluate((/** @type {HTMLImageElement} */ i) => i.complete && i.naturalWidth > 0)).toBe(true);
/** A room whose review shows this file, opened. @param {import('@playwright/test').Page} page @param {string} title @param {string} name @param {string | Buffer} bytes */
async function showing(page, title, name, bytes, draft = `![The plan](${name})\n\nAfter it.`) {
  const r = m.room(title);
  await m.put(name, bytes);
  await r.send('show_block', draft, [name]);
  return { r, block: await r.open(page) };
}

test('#2219 an SVG is drawn in Preview and Lines with its own styles, and nothing in it runs or is asked for', async ({ page, context }) => {
  /** @type {string[]} */
  const asked = [];
  const origin = m.app.origin;
  context.on('request', (r) => asked.push(r.url()));
  const script = `fetch('${origin}/from-script'); top.ran = true; parent.postMessage('ran', '*')`;
  const bytes = `<?xml version="1.0"?><?xml-stylesheet href="${origin}/from-sheet.css" type="text/css"?>
<svg ${NS} xmlns:xlink="http://www.w3.org/1999/xlink" width="200" height="100" onload="${script}">
  <style>@import url('${origin}/from-import.css'); @font-face { font-family: far; src: url('${origin}/from-font.woff2') } .b { fill: rgb(0,0,255); font-family: far }</style>
  <script>${script}</script><script href="${origin}/from-src.js"/>
  <image href="${origin}/from-image.png" width="9" height="9"/><use xlink:href="${origin}/from-use.svg#a"/>
  <foreignObject width="9" height="9"><iframe xmlns="http://www.w3.org/1999/xhtml" src="${origin}/from-frame"/></foreignObject>
  <a href="${origin}/from-link" target="_top"><rect class="b" width="200" height="100"/><text class="b">far</text></a>
</svg>`;
  const { block } = await showing(page, 'Script', 'plan.svg', bytes);
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(block, view).click();
    const img = block.getByRole('img', { name: 'The plan' });
    await loaded(img);
    expect(await middle(img), 'blue, by its own style').toEqual([0, 0, 255, 255]);
    expect(await img.evaluate((/** @type {HTMLImageElement} */ i) => [i.width, i.height])).toEqual([200, 100]);
  }
  const at = page.url();
  await viewRadio(block, 'Preview').click();
  await block.getByRole('img', { name: 'The plan' }).click();
  await expect(viewRadio(block, 'Lines'), 'a click picks its line, as on any picture').toBeChecked();
  expect(page.url()).toBe(at);
  expect(context.pages()).toHaveLength(1);
  expect(await page.evaluate(() => /** @type {any} */ (window).ran)).toBeUndefined();
  expect(asked.filter((url) => url.includes('/from-'))).toEqual([]);
});

test('#2219 an SVG’s address, opened in a tab, downloads it, and no page opens', async ({ page, context }) => {
  const { block } = await showing(page, 'Its address', 'plan.svg', `<svg ${NS} width="9" height="9"><script>top.ran = true</script></svg>`);
  const img = block.getByRole('img', { name: 'The plan' });
  await loaded(img);
  const url = await img.evaluate((/** @type {HTMLImageElement} */ i) => i.src);
  const tab = await context.newPage();
  const download = tab.waitForEvent('download');
  await tab.goto(url).catch(() => {}); // a download ends the navigation
  expect((await download).suggestedFilename()).toBe('plan.svg');
  expect(tab.url()).toBe('about:blank');
});

test('#2219 an SVG with a viewBox and no size is drawn in its shape, no wider than the draft and large enough to see', async ({ page }) => {
  for (const [title, attributes, width, height] of /** @type {const} */ ([
    ['Its viewBox', 'viewBox="0 0 400 225"', 400, 225],
    ['Wide', 'viewBox="0 0 6000 3000" width="100%"', null, null],
    ['Small units', 'viewBox="0 0 1 0.5"', 300, 150],
    ['No size', '', 300, 150],
  ])) {
    const { block } = await showing(page, title, 'plan.svg', `<svg ${NS} ${attributes}>${RED}</svg>`);
    const img = block.getByRole('img', { name: 'The plan' });
    await loaded(img);
    const box = /** @type {{ width: number, height: number }} */ (await img.boundingBox());
    if (width) expect([Math.round(box.width), Math.round(box.height)], title).toEqual([width, height]);
    else {
      expect(Math.abs(box.width / box.height - 2), title).toBeLessThan(0.01);
      expect(box.width).toBeLessThanOrEqual(/** @type {any} */ (await block.boundingBox()).width);
    }
  }
});

test('#2219 a still AVIF and a moving one are pictures, with no controls', async ({ page }) => {
  for (const name of ['still.avif', 'moving.avif']) {
    const { block } = await showing(page, name, name, await avif(name));
    const img = block.getByRole('img', { name: 'The plan' });
    await loaded(img);
    expect(await img.evaluate((/** @type {HTMLImageElement} */ i) => [i.width, i.height, i.naturalWidth])).toEqual([80, 40, 80]);
    await expect(block.locator('.md-still, .md-player')).toHaveCount(0);
  }
});

test('#2219 with reduced motion, a moving AVIF and a moving SVG hold still until Play, and one that doesn’t move has no button', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const moving = `<svg ${NS} width="80" height="40"><rect width="100%" height="100%" fill="rgb(255,0,0)"><animate attributeName="fill" values="rgb(255,0,0);rgb(0,0,255)" calcMode="discrete" dur="0.4s" repeatCount="indefinite"/></rect></svg>`;
  for (const [title, name, bytes] of /** @type {const} */ ([
    ['Moving AVIF', 'moving.avif', await avif('moving.avif')],
    ['Moving SVG', 'moving.svg', moving],
    ['Moving SVG with no size', 'sizeless.svg', moving.replace('width="80" height="40"', '')],
  ])) {
    const { block } = await showing(page, title, name, bytes);
    const still = block.locator('.md-still canvas');
    await expect.poll(async () => (await middle(still))[0], { message: `${title}: red, its first frame` }).toBeGreaterThan(240);
    const seen = new Set();
    for (const until = Date.now() + 700; Date.now() < until; ) seen.add((await still.screenshot({ animations: 'allow' })).toString('base64'));
    expect(seen.size, title).toBe(1);
    const before = await still.boundingBox();
    await block.getByRole('button', { name: 'Play The plan' }).click();
    expect(await block.locator('.md-still img').boundingBox(), `${title}: nothing moves`).toEqual(before);
  }
  const { block } = await showing(page, 'Still SVG', 'plan.svg', `<svg ${NS} width="9" height="9">${RED}</svg>`);
  await loaded(block.getByRole('img', { name: 'The plan' }));
  await expect(block.getByRole('button', { name: /^Play/ })).toHaveCount(0);
});

test('#2219 a picture that was taken and the browser can’t draw shows its alt text and a link that downloads it', async ({ page }) => {
  const still = await avif('still.avif');
  for (const [title, name, bytes] of /** @type {const} */ ([
    ['A broken SVG', 'plan.svg', `<svg ${NS} width="9" height="9">${UNDRAWN}</svg>`],
    ['A broken AVIF', 'plan.avif', Buffer.concat([still.subarray(0, still.length - 60), Buffer.alloc(60, 0xff)])],
  ])) {
    const { block } = await showing(page, title, name, bytes);
    const words = block.locator('.img-failed');
    await expect(words, title).toHaveText(`“The plan” couldn’t be drawn. Download ${name}`);
    await expect(block.getByText('After it.')).toBeVisible();
    const download = page.waitForEvent('download');
    await words.getByRole('link', { name: `Download ${name}` }).click();
    expect((await download).suggestedFilename()).toBe(name);
  }
});

test('#2219 the link to a picture the browser can’t draw keeps focus as another agent comments, with nothing below it moving, and goes after a link around the picture', async ({
  page,
}) => {
  const broken = `<svg ${NS} width="300" height="200">${UNDRAWN}</svg>`;
  const { r, block } = await showing(page, 'Keeps focus', 'plan.svg', broken);
  const link = block.getByRole('link', { name: 'Download plan.svg' });
  await link.focus();
  const after = block.getByText('After it.');
  const before = (await after.boundingBox())?.y;
  await after.evaluate((el) => {
    const box = /** @type {HTMLElement} */ (el.closest('[data-block-item]'));
    const id = box.dataset.blockItem;
    /** @type {any} */ (window).tops = [];
    const look = () => {
      const now = [...document.querySelectorAll(`[data-block-item="${id}"] p`)].find((p) => p.textContent === 'After it.');
      if (now) /** @type {any} */ (window).tops.push(Math.round(now.getBoundingClientRect().y));
      requestAnimationFrame(look);
    };
    look();
  });
  await r.comment(3);
  await synced(page, m.app);
  await expect(block.locator('[data-thread="critic-1"]')).toHaveCount(1);
  await expect(link).toBeFocused();
  expect(await page.evaluate(() => new Set(/** @type {any} */ (window).tops).size), `it was at ${before}`).toBe(1);

  const linked = await showing(page, 'In a link', 'plan.svg', broken, '[![The plan](plan.svg)](https://example.com/)\n\nAfter it.');
  await expect(linked.block.locator('.img-failed')).toHaveText('“The plan” couldn’t be drawn.');
  await expect(linked.block.getByRole('link', { name: 'Download plan.svg' })).toBeVisible();
  await expect(linked.block.locator('a a')).toHaveCount(0);
});

test('#2219 a picture whose first request fails for a moment is asked for once more, and shows', async ({ page }) => {
  allowPageError(page, /ERR_FAILED|Failed to load/, { times: 3 });
  let asked = 0;
  await page.route(/\/files\/plan\.svg/, (route) => (++asked === 1 ? route.abort() : route.continue()));
  const { block } = await showing(page, 'A moment', 'plan.svg', `<svg ${NS} width="9" height="9">${RED}</svg>`);
  await loaded(block.getByRole('img', { name: 'The plan' }));
  await expect(block.locator('.img-failed')).toHaveCount(0);
});

test('#2219 an SVG with black lines and no background can be seen in the dark theme, held still too, and takes its own light colors', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  const lines = `<style>@media (prefers-color-scheme: dark) { path { stroke: rgb(0,0,0) } }</style><path d="M0 0H300" stroke="black"/>`;
  for (const [title, inside] of [
    ['Dark', lines],
    ['Dark and still', `${lines}<set attributeName="x" to="1"/>`],
  ]) {
    const { block } = await showing(page, title, 'plan.svg', `<svg ${NS} width="300" height="100">${inside}</svg>`);
    const drawn = block.getByRole('img', { name: 'The plan' });
    await expect.poll(() => middle(drawn), title).toEqual([255, 255, 255, 255]);
  }
});

test('#2219 a picture at another address that can’t load has no link to download it', async ({ page }) => {
  allowPageError(page, /404/, { times: 3 });
  const r = m.room('Elsewhere');
  await r.send('show_block', `![Elsewhere](${m.app.origin}/media/none.png)`, []);
  const words = (await r.open(page)).locator('.img-failed');
  await expect(words).toHaveText('This image couldn’t load. It shows: Elsewhere');
  await expect(words.getByRole('link')).toHaveCount(0);
});
