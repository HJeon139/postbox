// Words typed in a review’s comment box and not sent are never lost by opening a box (designs/review-cases.md, 3.38 and
// “What a review offers”, 2a.10): another one sets them aside, and the one they’re in stays as it is.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-box-words');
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

test('a correction typed and not sent is there again after Edit on another sent comment', async ({ page }) => {
  const r = await room.open(page, 'Two corrections', { content: 'One.\nTwo.' });
  await room.app.rt.act(r.where, r.itemOf().id, 'submit', { verdict: 'comment', comments: [1, 2].map((line) => ({ line, text: `Why ${line}?` })) });
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  const edit = (/** @type {number} */ n) => threadOf(r, `you-1-${n}`).getByRole('button', { name: /^Edit your sent/ });
  for (const n of [1, 2]) if (!(await edit(n).isVisible())) await lineOf(r, `you-1-${n}`).click();
  await edit(1).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Say which.');
  await edit(2).click();
  await edit(1).click();
  await expect(threadOf(r, 'you-1-1').getByRole('textbox')).toHaveValue('Why 1? Say which.');
});

for (const by of ['its line’s button', 'the line itself'])
  test(`a press on ${by} while its box is open keeps the words and the caret, and focuses it`, async ({ page }) => {
    const r = await room.open(page, `Pressed again, ${by}`, { content: 'One.\nTwo.' });
    await viewRadio(r.block, 'Lines').click();
    const gutter = r.block.getByRole('button', { name: 'Comment on line 1' });
    await gutter.click();
    await page.keyboard.type('Half thought');
    for (let i = 0; i < 'thought'.length; i++) await page.keyboard.press('ArrowLeft');
    if (by === 'the line itself') await r.block.locator('.rv-line .tx', { hasText: 'One.' }).click();
    else await gutter.click();
    const box = r.block.getByRole('textbox', { name: 'Comment on line 1' });
    await expect(box).toBeFocused();
    await page.keyboard.type('a ');
    await expect(box).toHaveValue('Half a thought');
  });

test('a press on Comment on the whole app while its box is open keeps the words and the caret', async ({ page }) => {
  const r = await room.open(page, 'The whole app again', { content: 'One.' });
  const author = r.tools('author');
  expect(author.show_app({ id: 'board-again', title: 'Board', code: '<h1>One</h1>' }).ok).toBe(true);
  const look = { id: 'look-again', type: 'review', version: 1, title: 'Look', fallback: 'x', format: 'app', appId: 'board-again' };
  expect(author.show_block({ block: look }).ok).toBe(true);
  await synced(page, room.app);
  const block = page.locator('[data-block-item]', { has: page.locator('iframe.app-iframe') });
  const whole = block.getByRole('button', { name: 'Comment on the whole app' });
  await whole.click();
  await page.keyboard.type('Too dense');
  await whole.click();
  await page.keyboard.type('.');
  await expect(block.getByRole('textbox')).toHaveValue('Too dense.');
});

for (const reload of [false, true])
  test(`a draft comment on a review dismissed and then opened again by its agent is still a draft${reload ? ', after a reload too' : ''}`, async ({ page }) => {
    const r = await room.open(page, `Dismissed${reload ? ', reloaded' : ''}`, { content: 'One.\nTwo.' });
    await viewRadio(r.block, 'Lines').click();
    await r.block.getByRole('button', { name: 'Comment on line 2' }).click();
    await page.keyboard.type('Not sent yet.');
    await page.keyboard.press('Control+Enter');
    await r.block.getByRole('button', { name: 'Dismiss' }).click();
    await expect(r.block.getByRole('button', { name: 'Submit review' })).toHaveCount(0);
    await expect.poll(() => r.itemOf().answer?.read, { message: 'the author heard the dismissal' }).toBe(true);
    if (reload) {
      await page.reload();
      await synced(page, room.app);
    }
    await r.reviseTo('One.\nTwo.\nThree.', 'One.\nTwo.');
    await synced(page, room.app);
    await expect(r.block.locator('.rv-thread', { hasText: 'Not sent yet.' }).locator('.status-tag.draft')).toBeVisible();
    expect(r.itemOf().block.threads ?? [], 'and nothing was sent').toHaveLength(0);
  });
