// What a review’s video or picture says when it can’t be shown (#2219, designs/architecture/review-media.md, “On the
// page”): whether its file is gone, can’t be played here, or didn’t come, said in a box that keeps its size.

import { randomFillSync } from 'node:crypto';
import { readdir, rm, truncate } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { png } from '../png.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { clip, mediaRoom, soundOnly } from './review-media.mjs';
import { expectTidyText } from './text-layout.mjs';

const DRAFT = '# The run\n\n![The run](clip.mp4)\n\nAfter it.';
const GONE = '“The run” can’t be shown: Postbox no longer has the file. Ask its author to show it again.';
/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-video-fails');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/** A room whose review shows these bytes as clip.mp4. @param {string} title @param {Buffer} bytes */
async function showing(title, bytes, draft = DRAFT) {
  const r = m.room(title);
  await m.put('clip.mp4', bytes);
  await r.send('show_block', draft, ['clip.mp4']);
  return r;
}
/** The copies a room’s review has on disk. @param {ReturnType<typeof m.room>} r */
const copies = async (r) => {
  const folder = join(m.app.root, 'data/reviews', r.t.id, `${r.itemOf().id}.files`);
  return (await readdir(folder)).map((name) => join(folder, name));
};
const said = (block) => block.locator('.img-failed');
/** An MP4 by its first bytes, with noise for the rest. */
const noise = () => Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('ftypisom\0\0\0\0'), randomFillSync(Buffer.alloc(20_000))]);

test('#2219 a video the browser can’t play says so, in Preview and Lines, with a link that downloads it', async ({ page }) => {
  const r = await showing('Can’t play', noise());
  const block = await r.open(page);
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(block, view).click();
    await expect(said(block)).toHaveText('This browser can’t play “The run”. Download clip.mp4');
    await expectTidyText(page);
  }
  const download = page.waitForEvent('download');
  await block.getByRole('link', { name: 'Download clip.mp4' }).click();
  expect((await download).suggestedFilename()).toBe('clip.mp4');
  await expect(said(block), 'the review stays open').toBeVisible();
});

test('#2219 a video with a sound this browser plays and a picture it can’t keeps its player, and says so over it', async ({ page }) => {
  const r = await showing('Sound alone', await soundOnly());
  const block = await r.open(page);
  await expect(said(block)).toHaveText('This browser can’t show a picture for “The run”. Download clip.mp4');
  await expect(block.locator('video')).toHaveJSProperty('controls', true);
  await r.comment(5);
  await synced(page, m.app);
  await expect(block.locator('[data-thread="critic-1"]')).toHaveCount(1);
  await expect(said(block), 'once, also drawn again').toHaveCount(1);
});

for (const [how, lose] of /** @type {const} */ ([
  ['gone from the disk', rm],
  ['cut short on the disk', (path) => truncate(path, 1000)],
]))
  test(`#2219 a file ${how} says so at its place, the rest of the review shows, and it shows once its agent sends it again`, async ({ page }) => {
    allowPageError(page, /404/, { times: 20 });
    const r = m.room(`Lost: ${how}`);
    await m.put('clip.mp4', await clip());
    await m.put('a.png', png(120, 80));
    const draft = `${DRAFT}\n\n![Before](a.png)`;
    await r.send('show_block', draft, ['clip.mp4', 'a.png']);
    for (const path of await copies(r)) await lose(path);
    const block = await r.open(page);
    await expect(said(block)).toHaveText([GONE, GONE.replace('The run', 'Before')]);
    await expect(block.getByText('After it.')).toBeVisible();
    await r.send('update_block', draft, ['clip.mp4', 'a.png']);
    await expect(said(block)).toHaveCount(0);
    await expect.poll(() => block.locator('video').evaluate((v) => v.videoWidth)).toBe(320);
    await expect.poll(() => block.locator('img.md-img').evaluate((i) => i.naturalWidth)).toBe(120);
    expect(r.itemOf().revision ?? 1, 'the person has seen it: no new revision').toBe(1);
  });

test('#2219 in a table at 375 px, a player is wide enough to use, its words can all be read, and they leave a player’s controls free', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 });
  const long = 'sign_in_flow_recorded_on_a_slow_connection_with_the_spinner.mp4';
  const alt = 'The whole sign-in flow, from the form to the first message, recorded on a slow connection with the new spinner';
  for (const [title, name, bytes] of /** @type {const} */ ([
    ['Can’t play in a table', alt, noise()],
    ['Can’t play, named by its file', '', noise()],
    ['Sound alone in a table', alt, await soundOnly()],
    ['Sound alone, named by its file', '', await soundOnly()],
  ])) {
    const r = m.room(title);
    await m.put(long, bytes);
    await r.send('show_block', `| What | Shown |\n|---|---|\n| Clip | ![${name}](${long}) |`, [long]);
    const block = await r.open(page);
    const words = said(block);
    await expect(words, 'whole, however long').toContainText(`“${name || long}”`);
    const box = /** @type {{ x: number, y: number, width: number, height: number }} */ (await block.locator('.md-player').boundingBox());
    expect(Math.round(box.width)).toBe(220);
    const at = /** @type {{ x: number, y: number, width: number, height: number }} */ (await words.boundingBox());
    expect.soft(at.x, `${title}: its left edge`).toBeGreaterThanOrEqual(box.x);
    expect.soft(at.x + at.width, `${title}: its right edge`).toBeLessThanOrEqual(box.x + box.width);
    for (const over of await block.locator('.md-over, .img-failed').evaluateAll((els) => els.map((el) => el.scrollWidth - el.clientWidth)))
      expect.soft(over, title).toBeLessThanOrEqual(0);
    // The end is reached by keyboard, through its link.
    const link = block.getByRole('link', { name: `Download ${long}` });
    await link.focus();
    const end = /** @type {{ y: number, height: number }} */ (await link.boundingBox());
    expect.soft(end.y + end.height, `${title}: its link, once it has focus`).toBeLessThanOrEqual(box.y + box.height);
    const cover = block.locator('.md-over');
    if (await cover.count()) expect.soft((await cover.boundingBox())?.height, 'its controls are below the words').toBeLessThanOrEqual(box.height - 54);
  }
});

test('#2219 a revision that rewords a video’s alt text rewords what’s said of it', async ({ page }) => {
  for (const [title, bytes, words] of /** @type {const} */ ([
    ['Reworded, can’t play', noise(), 'This browser can’t play “In new words”.'],
    ['Reworded, sound alone', await soundOnly(), 'This browser can’t show a picture for “In new words”.'],
  ])) {
    const r = await showing(title, bytes);
    const block = await r.open(page);
    await expect(said(block)).toContainText('“The run”');
    await r.send('update_block', DRAFT.replace('[The run]', '[In new words]'), ['clip.mp4']);
    await expect(said(block)).toContainText(words);
  }
});

test('#2219 a first request that fails for a moment is tried once more, and the video loads', async ({ page }) => {
  allowPageError(page, /ERR_FAILED|Failed to load/, { times: 3 });
  const r = await showing('A moment', await clip());
  let asked = 0;
  await page.route(/\/files\/clip\.mp4/, (route) => (++asked === 1 ? route.abort() : route.continue()));
  const block = await r.open(page);
  await expect.poll(() => block.locator('video').evaluate((v) => v.videoWidth)).toBe(320);
  expect(asked).toBeGreaterThan(1);
  await expect(said(block)).toHaveCount(0);
});

test('#2219 with no answer from Postbox, the place says so, and asks again when the review is drawn again', async ({ page }) => {
  allowPageError(page, /ERR_FAILED|Failed to load/, { times: 20 });
  const r = await showing('No answer', await clip());
  let away = true;
  await page.route(/\/files\/clip\.mp4/, (route) => (away ? route.abort() : route.continue()));
  const block = await r.open(page);
  await expect(said(block)).toHaveText('“The run” didn’t load. Check that Postbox is running, then reload the page.');
  away = false;
  await r.comment(5);
  await expect.poll(() => block.locator('video').evaluate((v) => v.videoWidth)).toBe(320);
});

test('#2219 a video damaged partway stops there and says so; it never starts again from the beginning, and focus goes to the words', async ({ page }) => {
  const r = await showing('Damaged', await clip());
  const block = await r.open(page);
  const video = block.locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThan(1);
  await video.focus();
  // What the browser says of a part it can’t decode: whether damaged bytes are one, or are drawn as noise, is up to each
  // computer’s decoder.
  await video.evaluate((v) => v.dispatchEvent(new Event('error')));
  await expect(said(block)).toHaveText('This browser can’t play the rest of “The run”. Download clip.mp4');
  await expect(said(block)).toBeFocused();
  await expect(video).toHaveCount(0);
});

for (const [what, bytes] of /** @type {const} */ ([
  ['a portrait video loads', clip],
  ['a video fails', async () => noise()],
  ['a video turns out to have sound alone', soundOnly],
]))
  test(`#2219 at 375 px, when ${what} while the person presses Submit, nothing moves and the press counts`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 800 });
    const r = await showing(`Pressed as ${what}`, await bytes(), '![The run](clip.mp4)');
    /** @type {() => void} */
    let letGo = () => {};
    const held = new Promise((ok) => (letGo = () => ok(undefined)));
    await page.route(/\/files\/clip\.mp4/, async (route) => {
      await held;
      await route.continue();
    });
    const block = await r.open(page);
    await block.getByRole('radio', { name: 'Approve' }).click();
    const submit = block.getByRole('button', { name: /Submit/ });
    await submit.scrollIntoViewIfNeeded();
    const at = /** @type {{ x: number, y: number, width: number, height: number }} */ (await submit.boundingBox());
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    await page.mouse.down();
    letGo();
    await expect
      .poll(() => block.evaluate((b) => !!b.querySelector('.img-failed') || (b.querySelector('video')?.videoWidth ?? 0) > 0), {
        message: 'it loaded, or said why not',
      })
      .toBe(true);
    expect((await submit.boundingBox())?.y, 'Submit is where it was').toBe(at.y);
    await page.mouse.up();
    await expect.poll(() => r.itemOf().answered, { message: 'the press counted' }).toBe(true);
  });
