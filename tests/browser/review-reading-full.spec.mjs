// A person’s place in a review full screen, where its own box scrolls (#2217, designs/review-cases.md, “Your place
// inside a comment”, rows 4.6 to 4.8; designs/architecture/reading-place.md, “How it meets the rest”): through their
// own redraws, a diagram that comes late, a playing video, and a revision that moves the review past what’s loaded.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { clip, mediaRoom, play } from './review-media.mjs';
import { away, drawnNow, openReading, pointOn, replyIn, scrollTo, staysThrough, toMiddle, topOf, update } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
/** @type {Awaited<ReturnType<typeof mediaRoom>>} */
let media;
test.beforeAll(async () => {
  room = await roundsRoom('review-reading-full');
  media = await mediaRoom('review-reading-video');
  await media.put('clip.mp4', await clip());
});
test.afterAll(async () => {
  await room?.app.stop();
  await media?.app.stop();
});
failOnPageErrors(test);

const goFull = (/** @type {import('@playwright/test').Locator} */ block) => block.getByRole('button', { name: 'Full screen', exact: true }).click();

for (const view of ['Preview', 'Lines'])
  test(`in ${view}, a draft comment the person adds and deletes leaves the view where it is`, async ({ page }) => {
    const r = await openReading(page, room, `Adds and deletes, ${view}`, 'full screen', view);
    const button = r.block.locator(`[data-reply="${r.long}"]`);
    const last = r.block.locator(`[data-thread="${r.long}"] > [data-said]`).last();
    await toMiddle(button);
    await staysThrough(room, last, 'a comment box opened', () => button.click());
    await r.block.locator('textarea[data-new-comment]').fill('My draft words');
    await staysThrough(room, last, 'a draft comment added', () => page.keyboard.press('Control+Enter'));
    await staysThrough(room, last, 'and deleted', () => r.block.getByRole('button', { name: /^Delete your comment/ }).click());
    await expect(r.block.getByText('My draft words')).toHaveCount(0);
  });

test('a thread closed by key, its line scrolled out of sight above, leaves the line where it was', async ({ page }) => {
  const r = await openReading(page, room, 'Closed from below', 'full screen', 'Lines');
  const line = r.block.locator(`[data-part="thread:${r.long}"]`);
  await toMiddle(r.said(20));
  await line.evaluate((n) => n.focus({ preventScroll: true }));
  await frames(page);
  await staysThrough(room, line, 'its line', () => page.keyboard.press('Enter'));
  await expect(line).toHaveAttribute('aria-expanded', 'false');
});

test('its message keeps its place among the messages, for a screen reader, through an update', async ({ page }) => {
  const r = await openReading(page, room, 'Counted', 'full screen', 'Lines', { replies: 0 });
  const item = page.locator('#main > [data-key]', { has: r.block });
  const place = () => item.evaluate((n) => [n.getAttribute('aria-posinset'), n.getAttribute('aria-setsize')]);
  const was = await place();
  expect(was.every(Boolean), 'it says which message it is, and of how many').toBe(true);
  await replyIn(r, () => true);
  await drawnNow(page, room);
  await expect(r.block.getByText('Reply 1: this is long').first()).toBeVisible();
  expect(await place()).toEqual(was);
});

test('a diagram below that comes late leaves the person back where they were', async ({ page }) => {
  const diagram = (/** @type {number} */ k) =>
    ['```mermaid', 'graph TD', `  Z${k}-->N0`, ...Array.from({ length: 14 }, (_v, i) => `  N${i}-->N${i + 1}`), '```'].join('\n');
  const draft = (/** @type {number} */ k) =>
    `# A plan\n\n${Array.from({ length: 30 }, (_v, i) => `Paragraph ${i} of the plan.`).join('\n\n')}\n\n${diagram(k)}\n\n${diagram(k + 10)}`;
  const r = await room.open(page, 'Late below', { content: draft(1) });
  await goFull(r.block);
  await viewRadio(r.block, 'Preview').click();
  const drawn = r.block.locator('figure.diagram iframe[data-sized]');
  await r.block.getByTitle('Diagram').last().scrollIntoViewIfNeeded();
  await expect(drawn).toHaveCount(2);
  await settled(page);
  await away(page);
  const line = r.block.getByText('Paragraph 28 of the plan.', { exact: true });
  await scrollTo(line, 300);
  const was = await topOf(line);
  let go = () => {};
  const held = new Promise((ok) => (go = () => ok(null)));
  await page.route('**/sandbox/mermaid**', async (route) => {
    await held;
    await route.continue();
  });
  await update(r, { content: draft(2), previous: draft(1) });
  await drawnNow(page, room);
  expect((await topOf(line)) - was, 'the page ends sooner while they’re not drawn').toBeGreaterThan(10);
  go();
  await expect(drawn).toHaveCount(2);
  await drawnNow(page, room);
  expect(Math.abs((await topOf(line)) - was)).toBeLessThan(2);
});

test('a video the person plays goes on through their own change in the review, and the view stays', async ({ page }) => {
  const draft = `# The run\n\nWhat it shows.\n\n![The run](clip.mp4)\n\n${Array.from({ length: 40 }, (_v, i) => `Paragraph ${i} of the run.`).join('\n\n')}`;
  const r = media.room('Plays through the person’s own');
  await r.send('show_block', draft, ['clip.mp4']);
  await r.comment(3);
  const block = await r.open(page);
  await goFull(block);
  await viewRadio(block, 'Lines').click();
  const video = block.locator('video');
  await play(video);
  // With room below it for the box they open, which otherwise scrolls until it shows whole.
  await scrollTo(video, 120);
  await away(page);
  const was = await topOf(video);
  const player = await video.elementHandle();
  const before = await video.evaluate((/** @type {HTMLVideoElement} */ v) => v.currentTime);
  // Their own: a comment box on a line below it, which draws the review again, and a comment in it, which does too.
  await block.locator('.g-mark[data-line="7"]').click();
  await page.keyboard.type('Is this the final cut?');
  await page.keyboard.press('Control+Enter');
  await expect(block.getByText('Is this the final cut?')).toBeVisible();
  // And an agent’s, with the place put back.
  await r.comment(3);
  await synced(page, media.app);
  await expect(block.locator('[data-thread="critic-2"]')).toHaveCount(1);
  await settled(page);
  expect(await video.evaluate((now, then) => now === then, player), 'the same player').toBe(true);
  await expect.poll(() => video.evaluate((/** @type {HTMLVideoElement} */ v) => v.currentTime), { message: 'it plays on' }).toBeGreaterThan(before);
  expect(await video.evaluate((v) => [/** @type {any} */ (v).paused, /** @type {any} */ (v).heard]), 'never stopped').toEqual([false, []]);
  expect(Math.abs((await topOf(video)) - was), 'where it was on the screen').toBeLessThan(2);
});

test('a review that revisions move past what’s loaded shows each of them, and closes where its line is', async ({ page }) => {
  test.setTimeout(60_000);
  const r = await room.open(page, 'Past what’s loaded', {});
  seedBigRoom(room.app.store, r.thread.id, { count: 700 });
  await page.goto('about:blank');
  await page.goto(`${room.app.origin}/#/t/${r.thread.id}`);
  await synced(page, room.app);
  await settled(page);
  await page.locator('#main').focus();
  await page.keyboard.press('Home');
  await expect(r.block).toBeVisible();
  await settled(page);
  await goFull(r.block);
  const line = r.block.getByText(/^Paragraph 12 /).first();
  await toMiddle(line);
  await pointOn(line);
  const revision = page.locator('.rv-full .rv-revision');
  const revised = async (/** @type {number} */ n) => {
    await staysThrough(room, line, `revision ${n}`, () => r.revise());
    await expect(revision).toContainText(`Revision ${n}`);
  };
  // More messages than the page keeps of those past what’s loaded, before the review moves there and after.
  const messages = async () => {
    for (let i = 0; i < 25; i++) {
      const said = arrange.post(room.app.rt, r.thread.id, { kind: 'agent', text: `Note ${i}.`, status: 'streaming' });
      arrange.setItem(room.app.rt, r.thread.id, said.id, { status: 'done' });
    }
    await synced(page, room.app);
  };
  await messages();
  await revised(2);
  await revised(3);
  await messages();
  await revised(4);
  await page.keyboard.press('Escape');
  await expect(page.locator('.rv-full')).toHaveCount(0);
  await settled(page);
  await frames(page);
  const moved = page.locator('#main > [data-key]:focus');
  await expect(moved, 'focus is on the line that says it moved').toHaveClass(/moved/);
  await expect(moved).toBeInViewport();
});
