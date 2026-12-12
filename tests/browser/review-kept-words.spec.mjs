// What the reviews of one-line threads (#2259) left for this change (designs/review-cases.md, “What needs you, and
// Approve”): words typed in one box as another opens, a long thread that grew while closed, a press an update lands in
// the middle of, and math in an app review’s comments.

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
  const say = (/** @type {any[]} */ said) => expect(r.tools('critic').review_block({ blockId: r.blockId, comments: said }).ok).toBe(true);
  say(comments);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  return { ...r, say };
}

test('words typed in one reply’s box are there again after Reply on another thread, or a comment on a line', async ({ page }) => {
  const r = await twoThreads(page, 'Two replies');
  for (const id of ['critic-1', 'critic-2']) await lineOf(r, id).click();
  await replyIn(r, 'critic-1').click();
  await page.keyboard.type('Half of one');
  await replyIn(r, 'critic-2').click();
  await page.keyboard.type('Half of two');
  await replyIn(r, 'critic-1').click();
  await expect(threadOf(r, 'critic-1').getByRole('textbox')).toHaveValue('Half of one');
  await r.block.getByRole('button', { name: 'Comment on line 3' }).click();
  await page.keyboard.type('Half of three');
  await replyIn(r, 'critic-2').click();
  await expect(threadOf(r, 'critic-2').getByRole('textbox')).toHaveValue('Half of two');
  await r.block.getByRole('button', { name: 'Comment on line 3' }).click();
  await expect(r.block.getByRole('textbox', { name: 'Comment on line 3' })).toHaveValue('Half of three');
});

test('a thread closed and grown meanwhile opens with its first and newest two, as one opened for the first time', async ({ page }) => {
  const r = await twoThreads(page, 'Grew while closed');
  await lineOf(r, 'critic-1').click();
  await lineOf(r, 'critic-1').click();
  for (let i = 1; i <= 29; i++) r.say([{ threadId: 'critic-1', text: `Reply ${i}.` }]);
  await synced(page, room.app);
  await lineOf(r, 'critic-1').click();
  await expect(threadOf(r, 'critic-1').locator('.c')).toHaveCount(3);
  await expect(threadOf(r, 'critic-1').getByRole('button', { name: 'Show 27 more replies' })).toBeVisible();
});

for (const press of ['a thread’s line', 'Reply'])
  test(`a press on ${press} counts though an update lands before the button comes up`, async ({ page }) => {
    const r = await twoThreads(page, `Pressed, ${press}`);
    if (press === 'Reply') await lineOf(r, 'critic-1').click();
    const target = press === 'Reply' ? replyIn(r, 'critic-1') : lineOf(r, 'critic-1');
    await settled(page);
    const box = await target.boundingBox();
    if (!box) throw new Error('It has no box.');
    await page.mouse.move(box.x + 12, box.y + box.height / 2);
    await page.mouse.down();
    r.say([{ threadId: 'critic-2', text: 'And another.' }]);
    await synced(page, room.app);
    await page.mouse.up();
    if (press === 'Reply') await expect(threadOf(r, 'critic-1').getByRole('textbox')).toBeFocused();
    else await expect(lineOf(r, 'critic-1')).toHaveAttribute('aria-expanded', 'true');
  });

test('math and diagrams are drawn in an app review’s comments, through an update too', async ({ page }) => {
  const r = await room.open(page, 'Math on an app', { content: 'One.' });
  const author = r.tools('author');
  expect(author.show_app({ id: 'board-math', title: 'Board', code: '<h1>One</h1>' }).ok).toBe(true);
  const look = { id: 'look-math', type: 'review', version: 1, title: 'Look', fallback: 'x', format: 'app', appId: 'board-math' };
  expect(author.show_block({ block: look }).ok).toBe(true);
  const say = (/** @type {any} */ c) => expect(r.tools('critic').review_block({ blockId: 'look-math', comments: [c] }).ok).toBe(true);
  say({ anchor: 'head', text: 'It costs $x^2$.\n\n```mermaid\ngraph TD\n  A-->B\n```' });
  await synced(page, room.app);
  const block = page.locator('[data-block-item]', { has: page.locator('iframe.app-iframe') });
  await block.locator('.rv-one').click();
  const drawn = async () => {
    await expect(block.locator('.rv-thread .katex').first()).toBeVisible();
    await expect(block.locator('.rv-thread figure.diagram iframe')).toHaveCount(1);
  };
  await drawn();
  say({ anchor: 'head', text: 'Another.' });
  await synced(page, room.app);
  await drawn();
});
