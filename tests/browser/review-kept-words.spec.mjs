// What the reviews of one-line threads (#2259) left for this change (designs/review-cases.md, “What needs you, and
// Approve”): a long thread that grew while closed, a press an update lands in the middle of, and math in an app review’s
// comments. Words typed in a box are in review-box-words.spec.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-kept-words');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const threadOf = (/** @type {any} */ r, /** @type {string} */ id) => r.block.locator(`[data-thread="${id}"]`);
const lineOf = (/** @type {any} */ r, /** @type {string} */ id) => threadOf(r, id).locator('.rv-one');
const replyIn = (/** @type {any} */ r, /** @type {string} */ id) => threadOf(r, id).getByRole('button', { name: /^Reply/ });

/** A review in Lines with critic’s comments on its lines 1 and 2. */
async function twoThreads(/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ title) {
  const r = await room.open(page, title, { content: 'One.\nTwo.\nThree.' });
  const comments = [1, 2].map((line) => ({ line, text: `Why ${line}?` }));
  const say = async (/** @type {any[]} */ said) => expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: said })).ok).toBe(true);
  await say(comments);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  return { ...r, say };
}

test('a thread closed and grown meanwhile opens with its first and newest two, as one opened for the first time', async ({ page }) => {
  const r = await twoThreads(page, 'Grew while closed');
  await lineOf(r, 'critic-1').click();
  await lineOf(r, 'critic-1').click();
  for (let i = 1; i <= 29; i++) await r.say([{ threadId: 'critic-1', text: `Reply ${i}.` }]);
  await synced(page, room.app);
  await lineOf(r, 'critic-1').click();
  await expect(threadOf(r, 'critic-1').locator('.c')).toHaveCount(3);
  await expect(threadOf(r, 'critic-1').getByRole('button', { name: 'Show 27 more replies' })).toBeVisible();
});

for (const where of ['Preview', 'Lines', 'full screen', 'the panel'])
  for (const lands of ['a comment', 'a revision that moves the review to the end'])
    test(`a press on a thread’s line or Reply counts in ${where}, though ${lands} lands before the button comes up`, async ({ page }) => {
      const text = 'One.\n\nTwo.\n\nThree.';
      const r = await room.open(page, `Pressed, ${where}, ${lands}`, { content: text, topic: where === 'the panel' });
      const say = async (/** @type {any[]} */ comments) => expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
      await say([1, 3].map((line) => ({ line, text: `Why ${line}?` })));
      room.app.rt.threads.addItem(r.where, { kind: 'voice', text: 'Said since.' });
      await synced(page, room.app);
      if (where !== 'Preview') await viewRadio(r.block, 'Lines').click();
      if (where === 'full screen') await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
      const held = async (/** @type {any} */ target, /** @type {() => void} */ update) => {
        await target.scrollIntoViewIfNeeded();
        await settled(page);
        const box = await target.boundingBox();
        if (!box) throw new Error('It has no box.');
        await page.mouse.move(box.x + 12, box.y + box.height / 2);
        await page.mouse.down();
        await update();
        await synced(page, room.app);
        await page.mouse.up();
        // The update’s redraw waits for the press to end (after-press.mjs, #2726), so it lands just after the click
        // and draws the thread anew: the press’s result is read from that drawing, never from the one it replaces.
        await drawn();
      };
      let was = text;
      let updates = 0;
      const update = async () => {
        updates++;
        if (lands === 'a comment') return await say([{ threadId: 'critic-2', text: 'And another.' }]);
        await r.reviseTo(`${was}\n\nMore.`, was);
        was = `${was}\n\nMore.`;
      };
      /** What only the update’s own drawing shows: critic’s thread on line 3 with its new reply, or the new revision. */
      const drawn = async () => {
        if (lands === 'a comment') return await expect(lineOf(r, 'critic-2').locator('.rv-count')).toHaveText(updates === 1 ? '1 reply' : `${updates} replies`);
        await expect(r.block.locator('.rv-revision')).toContainText(`Revision ${updates + 1}`);
      };
      await held(lineOf(r, 'critic-1'), update);
      await expect(lineOf(r, 'critic-1')).toHaveAttribute('aria-expanded', 'true');
      await held(replyIn(r, 'critic-1'), update);
      await expect(threadOf(r, 'critic-1').getByRole('textbox')).toBeFocused();
    });

test('a press taken back, by moving off before the button comes up, presses nothing though an update landed', async ({ page }) => {
  const r = await twoThreads(page, 'Pressed, moved off');
  await lineOf(r, 'critic-1').hover();
  await page.mouse.down();
  await r.say([{ threadId: 'critic-2', text: 'And another.' }]);
  await synced(page, room.app);
  await lineOf(r, 'critic-2').hover();
  await page.mouse.up();
  await synced(page, room.app);
  for (const id of ['critic-1', 'critic-2']) await expect(lineOf(r, id)).toHaveAttribute('aria-expanded', 'false');
});

test('a press on Resolve, settled by its starter before the button comes up, presses nothing', async ({ page }) => {
  const r = await twoThreads(page, 'Pressed, Resolve');
  await lineOf(r, 'critic-1').click();
  const button = threadOf(r, 'critic-1').getByRole('button', { name: /^Resolve/ });
  await button.hover();
  await page.mouse.down();
  expect((await r.tools('critic').review_block({ blockId: r.blockId, resolve: ['critic-1'] })).ok).toBe(true);
  await synced(page, room.app);
  await page.mouse.up();
  await synced(page, room.app);
  expect(r.itemOf().block.threads[0].status).toBe('resolved');
});

test('math and diagrams are drawn in an app review’s comments, through an update too', async ({ page }) => {
  const r = await room.open(page, 'Math on an app', { content: 'One.' });
  const author = r.tools('author');
  expect(author.show_app({ id: 'board-math', title: 'Board', code: '<h1>One</h1>' }).ok).toBe(true);
  const look = { id: 'look-math', type: 'review', version: 1, title: 'Look', fallback: 'x', format: 'app', appId: 'board-math' };
  expect(author.show_block({ block: look }).ok).toBe(true);
  const say = async (/** @type {any} */ c) => expect((await r.tools('critic').review_block({ blockId: 'look-math', comments: [c] })).ok).toBe(true);
  await say({ anchor: 'head', text: 'It costs $x^2$.\n\n```mermaid\ngraph TD\n  A-->B\n```' });
  await synced(page, room.app);
  const block = page.locator('[data-block-item]', { has: page.locator('iframe.app-iframe') });
  await block.locator('.rv-one').click();
  const drawn = async () => {
    await expect(block.locator('.rv-thread .katex').first()).toBeVisible();
    await expect(block.locator('.rv-thread figure.diagram iframe')).toHaveCount(1);
  };
  await drawn();
  await say({ anchor: 'head', text: 'Another.' });
  await synced(page, room.app);
  await drawn();
  // And on an older revision, whose comments are drawn without the app.
  expect((await r.tools('critic').review_block({ blockId: 'look-math', resolve: ['critic-1'] })).ok).toBe(true);
  expect(author.show_app({ id: 'board-two', title: 'Board two', code: '<h1>Two</h1>' }).ok).toBe(true);
  expect((await author.update_block({ block: { ...look, appId: 'board-two' } })).ok).toBe(true);
  await synced(page, room.app);
  await block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
  const older = page.locator('.rv-bare');
  if ((await older.locator('.rv-one').getAttribute('aria-expanded')) === 'false') await older.locator('.rv-one').click();
  await expect(older.locator('.katex').first()).toBeVisible();
  await expect(older.locator('figure.diagram iframe')).toHaveCount(1);
});
