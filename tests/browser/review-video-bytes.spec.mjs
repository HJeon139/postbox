// What a review’s long videos send (#2219, designs/architecture/review-media.md, “The route”): a seek gets what’s there,
// and videos that were played and paused hold no connection that the person’s next message would wait for.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { clip, longClip, mediaRoom } from './review-media.mjs';

const MB = 1000 * 1000;
/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let m;
test.beforeAll(async () => {
  m = await mediaRoom('review-video-bytes');
});
test.afterAll(async () => {
  await m?.app.stop();
});
failOnPageErrors(test);
test.use({ viewport: { width: 1280, height: 900 }, colorScheme: 'light' });

/**
 * Every answer Postbox gives to a request for a review’s file: its status, and how many bytes it wrote. Heard at the server:
 * the browser’s cache joins ranges into longer answers of its own.
 */
const answers = () => {
  /** @type {{ status: number, bytes: number }[]} */
  const all = [];
  m.app.server.on('request', (req, res) => {
    if (!req.url?.includes('/files/')) return;
    const { write } = res;
    let bytes = 0;
    res.write = (/** @type {Buffer} */ chunk, /** @type {any[]} */ ...rest) => {
      bytes += chunk.length;
      return write.call(res, chunk, ...rest);
    };
    res.on('close', () => all.push({ status: res.statusCode, bytes }));
  });
  return all;
};

test('#2219 a seek near the end of a 90 MB video plays from there, to its end, with less than half the file sent', async ({ page }) => {
  await m.put('long.mp4', await longClip(90 * MB));
  const r = m.room('Seek');
  await r.send('show_block', '![The run](long.mp4)', ['long.mp4']);
  const sent = answers();
  const block = await r.open(page);
  const video = block.locator('video');
  await expect.poll(() => video.evaluate((v) => v.readyState)).toBeGreaterThan(0);
  await video.evaluate((v) => {
    v.currentTime = 80;
    return v.play();
  });
  await expect.poll(() => video.evaluate((v) => v.currentTime)).toBeGreaterThan(80.5);
  expect(
    sent.every((a) => a.status === 206 && a.bytes <= 2 * 1024 * 1024),
    JSON.stringify(sent),
  ).toBe(true);
  expect(sent.length).toBeGreaterThan(2);
  expect(sent.reduce((sum, a) => sum + a.bytes, 0)).toBeLessThan(45 * MB);
  await expect.poll(() => video.evaluate((v) => [v.ended, v.currentTime]), { timeout: 20_000 }).toEqual([true, 90]);
});

test('#2219 with eight 60 MB videos played for a second and paused, a message is sent at once', async ({ page }) => {
  const bytes = await longClip(60 * MB);
  const names = Array.from({ length: 8 }, (_, i) => `v${i}.mp4`);
  for (const [i, name] of names.entries()) {
    bytes[bytes.length - 1] = i; // each a file of its own
    await m.put(name, bytes);
  }
  const r = m.room('Eight');
  await r.send('show_block', names.map((n) => `![${n}](${n})`).join('\n\n'), names);
  expect(r.itemOf().files).toHaveLength(8);
  let open = 0;
  m.app.server.on('request', (req, res) => {
    if (!req.url?.includes('/files/')) return;
    open++;
    res.on('close', () => open--);
  });
  const block = await r.open(page);
  await expect(block.locator('video')).toHaveCount(8);
  for (const name of names) {
    const video = block.getByLabel(name, { exact: true });
    await video.scrollIntoViewIfNeeded();
    await expect(video, 'it starts as it comes near').toHaveAttribute('src', /copy=/);
    await video.evaluate(async (v) => {
      await v.play();
      await new Promise((ok) => v.addEventListener('timeupdate', () => v.currentTime >= 1 && ok(undefined)));
      v.pause();
    });
  }
  await expect.poll(() => open, { message: 'no paused video holds an answer, and its connection, open' }).toBe(0);
  const took = await page.evaluate(async () => {
    const began = performance.now();
    await fetch('/api/state');
    return performance.now() - began;
  });
  expect(took).toBeLessThan(1000);
  await page.getByRole('textbox', { name: /Message/ }).fill('All eight look right.');
  await page.keyboard.press('Enter');
  const said = () => m.app.store.items(r.t.id).some((i) => i.kind === 'user' && i.text === 'All eight look right.');
  await expect.poll(said, { message: 'it reached Postbox', timeout: 2000 }).toBe(true);
  await synced(page, m.app);
});

test('#2219 a conversation of many videos asks for the ones near what shows, and for another once it’s scrolled to', async ({ page }) => {
  await m.put('one.mp4', await clip());
  const r = m.room('Many');
  await r.send('show_block', Array.from({ length: 30 }, (_, i) => `## Run ${i}\n\n![Run ${i}](one.mp4)`).join('\n\n'), ['one.mp4']);
  const block = await r.open(page);
  const started = () => block.locator('video[src]').evaluateAll((vs) => vs.map((v) => v.getAttribute('aria-label')));
  await expect.poll(async () => (await started()).length).toBeGreaterThan(0);
  await settled(page);
  expect((await started()).length, 'the ones near, of 30').toBeLessThan(10);
  const box = await block.boundingBox();
  for (const name of ['Run 0', 'Run 15']) {
    const video = block.getByLabel(name, { exact: true });
    await video.scrollIntoViewIfNeeded();
    await expect.poll(() => video.evaluate((v) => v.readyState), { message: `${name} loads` }).toBeGreaterThan(0);
  }
  expect((await started()).length).toBeLessThan(25);
  expect((await block.boundingBox())?.height, 'nothing grew as they loaded').toBe(box?.height);
});
