// A video in a review (#2219, designs/architecture/review-media.md, “On the page”): it never starts by itself, and once
// the person plays it, it goes on through whatever draws the review again.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { clip, mediaRoom, play } from './review-media.mjs';

const DRAFT = '# The run\n\nWhat it shows.\n\n![The run](clip.mp4)\n\nAfter it.';
/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-video');
  await m.put('clip.mp4', await clip());
  await m.put('clip.png', await clip());
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/** Marks the page’s video and notes its time, and gives what came of it once acted on: the same element, its time against the clock, and all it heard. */
async function through(page, act) {
  const read = () =>
    page.evaluate(() => {
      const v = /** @type {any} */ (document.querySelector('video.md-video'));
      globalThis.mine ??= v;
      return { same: v === globalThis.mine, time: v.currentTime, at: performance.now() / 1000, paused: v.paused, volume: v.volume, heard: v.heard };
    });
  const before = await read();
  await act();
  await synced(page, m.app);
  await expect.poll(async () => (await read()).at - before.at, { message: 'half a second of playing' }).toBeGreaterThan(0.5);
  const after = await read();
  expect({ same: after.same, paused: after.paused, volume: after.volume, heard: after.heard }).toEqual({ same: true, paused: false, volume: 0.3, heard: [] });
  expect(Math.abs(after.time - before.time - (after.at - before.at)), 'its time went on with the clock').toBeLessThan(0.3);
}

test('#2219 a video, known by its bytes whatever its name, has a player in Preview and Lines that doesn’t start by itself', async ({ page }) => {
  const r = m.room('By its bytes');
  await r.send('show_block', '![The run](clip.png)', ['clip.png']);
  const block = await r.open(page);
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(block, view).click();
    const video = block.getByLabel('The run');
    await expect(video).toHaveJSProperty('controls', true);
    await expect.poll(() => video.evaluate((v) => [v.videoWidth, v.videoHeight, v.paused, v.currentTime])).toEqual([320, 180, true, 0]);
  }
});

for (const view of ['Preview', 'Lines', 'full screen'])
  test(`#2219 in ${view}, a video plays on as another agent comments, and as a revision rewords the draft around it`, async ({ page }) => {
    const r = m.room(`Plays on in ${view}`);
    await r.send('show_block', DRAFT, ['clip.mp4']);
    const block = await r.open(page);
    if (view === 'Lines') await viewRadio(block, 'Lines').click();
    if (view === 'full screen') await block.getByRole('button', { name: 'Full screen' }).click();
    await play(block.locator('video'));
    await through(page, () => r.comment(7));
    await expect(block.locator('[data-thread="critic-1"]')).toHaveCount(1);
    const { copy } = r.itemOf().files[0];
    await through(page, () => r.send('update_block', DRAFT.replace('What it shows', 'What it shows, reworded'), ['clip.mp4']));
    await expect(block.getByText('What it shows, reworded.')).toBeVisible();
    expect(r.itemOf().files[0].copy, 'the same copy').toBe(copy);
    await expect(block.locator('video')).toHaveCount(1);
    expect(await page.evaluate(() => !!document.querySelector('.rv-full')), 'and the review is as it was').toBe(view === 'full screen');
  });

test('#2219 a video in the browser’s own full screen stays there as another agent comments', async ({ page }) => {
  const r = m.room('The browser’s full screen');
  await r.send('show_block', DRAFT, ['clip.mp4']);
  const block = await r.open(page);
  await play(block.locator('video'));
  // Chromium has no key for it: the person presses its button, which asks as this does.
  await page.evaluate(() => document.querySelector('video')?.requestFullscreen());
  await expect.poll(() => page.evaluate(() => document.fullscreenElement?.tagName)).toBe('VIDEO');
  await through(page, () => r.comment(7));
  expect(await page.evaluate(() => document.fullscreenElement?.tagName)).toBe('VIDEO');
});

test('#2219 switching from Preview to Lines and back, and a revision that comes to the end of the conversation, keep the video at its time', async ({
  page,
}) => {
  const r = m.room('Switched');
  await r.send('show_block', DRAFT, ['clip.mp4']);
  const block = await r.open(page);
  await play(block.locator('video'));
  await through(page, () => viewRadio(block, 'Lines').click());
  await expect(block.locator('.rv-line video')).toHaveCount(1);
  await through(page, () => viewRadio(block, 'Preview').click());
  m.app.rt.threads.addItem(r.t.id, { kind: 'user', text: 'How does it look?' });
  await through(page, () => r.send('update_block', `${DRAFT} More.`, ['clip.mp4']));
  expect(m.app.store.items(r.t.id).at(-1).id, 'the review came to the end').toBe(r.itemOf().id);
});

test('#2219 a caption reworded in a diff moves the player to the new line, and renames it', async ({ page }) => {
  const r = m.room('Reworded caption');
  await r.send('show_block', DRAFT, ['clip.mp4']);
  const block = await r.open(page);
  await viewRadio(block, 'Lines').click();
  await play(block.locator('video'));
  await r.send('update_block', DRAFT.replace('![The run]', '![The run, again]'), ['clip.mp4']);
  await synced(page, m.app);
  await viewRadio(block, 'Changes').click();
  await expect(block.locator('.rv-line.add video')).toHaveAttribute('aria-label', 'The run, again');
  expect(await block.locator('.rv-line.add video').evaluate((v) => [v.paused, v.currentTime > 0.2])).toEqual([false, true]);
  expect(await block.locator('.rv-line.del video').evaluate((v) => v.paused)).toBe(true);
});

test('#2219 a video the person plays goes on while they read far above it, and is there when they come back', async ({ page }) => {
  const r = m.room('Read on');
  for (let i = 0; i < 260; i++) m.app.rt.threads.addItem(r.t.id, { kind: 'user', text: `Message ${i}. ${'Words. '.repeat(20)}` });
  await r.send('show_block', DRAFT, ['clip.mp4']);
  const block = await r.open(page);
  await play(block.locator('video'));
  await through(page, async () => {
    await page.mouse.move(600, 400);
    await expect
      .poll(
        async () => {
          await page.mouse.wheel(0, -2000);
          return page.getByText('Message 200.').isVisible();
        },
        { message: 'far above it' },
      )
      .toBe(true);
  });
});

test('#2219 one video named twice is two players, each with its own time, also once the review is drawn again', async ({ page }) => {
  const r = m.room('Twice');
  await r.send('show_block', '![First](clip.mp4)\n\nBetween.\n\n![Second](clip.mp4)', ['clip.mp4']);
  const block = await r.open(page);
  const times = () => block.locator('video').evaluateAll((vs) => vs.map((v) => [v.getAttribute('aria-label'), Math.round(v.currentTime)]));
  await block.locator('video').evaluateAll((vs) =>
    Promise.all(
      vs.map((v, i) => {
        v.currentTime = i ? 60 : 20;
        return new Promise((ok) => v.addEventListener('seeked', ok, { once: true }));
      }),
    ),
  );
  expect(await times()).toEqual([
    ['First', 20],
    ['Second', 60],
  ]);
  await r.comment(3);
  await synced(page, m.app);
  await expect(block.locator('[data-thread="critic-1"]')).toHaveCount(1);
  expect(await times()).toEqual([
    ['First', 20],
    ['Second', 60],
  ]);
});

test('#2219 a page that still shows the revision before plays that revision’s video', async ({ page }) => {
  const r = m.room('The one before');
  await r.send('show_block', DRAFT, ['clip.mp4']);
  const block = await r.open(page);
  const url = await block.locator('video').getAttribute('src');
  await m.put('clip.mp4', Buffer.concat([await clip(), Buffer.alloc(8)]));
  await r.send('update_block', DRAFT, ['clip.mp4']);
  await m.put('clip.mp4', await clip());
  expect(await page.evaluate((u) => fetch(u).then((x) => x.status), url)).toBe(200);
  await synced(page, m.app);
  await expect(block.locator('video')).not.toHaveAttribute('src', url ?? '');
});

test('#2219 a click on a video in Lines plays it and opens no comment box; Tab reaches it by its alt text, full screen too', async ({ page }) => {
  const r = m.room('By mouse and keyboard');
  await r.send('show_block', DRAFT, ['clip.mp4']);
  const block = await r.open(page);
  await viewRadio(block, 'Lines').click();
  const video = block.locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThan(1);
  await video.click();
  await expect.poll(() => video.evaluate((v) => v.paused)).toBe(false);
  await expect(block.locator('textarea')).toHaveCount(0);
  for (const full of [false, true]) {
    const enter = block.getByRole('button', { name: full ? 'Exit full screen' : 'Full screen' });
    if (full) await block.getByRole('button', { name: 'Full screen' }).click();
    await enter.focus();
    const reached = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    await expect
      .poll(
        async () => {
          await page.keyboard.press('Tab');
          return reached();
        },
        { message: `Tab reaches the video, full screen: ${full}` },
      )
      .toBe('The run');
  }
});

test('#2219 a press on Play in a linked video only plays it; the link is beside it', async ({ page, context }) => {
  const r = m.room('Linked');
  await r.send('show_block', `[![The run](clip.mp4)](${m.app.origin}/favicon.svg)`, ['clip.mp4']);
  const block = await r.open(page);
  const video = block.locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThan(1);
  await video.click();
  await expect.poll(() => video.evaluate((v) => v.paused)).toBe(false);
  expect(context.pages()).toHaveLength(1);
});
