// #2912: the specs’ own helpers that open a review’s threads press on the block that’s on the page, though a read lands
// and the review is drawn again just as they do.

import { expect, test } from '@playwright/test';
import { holdAnswers } from './hold-answers.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { openThreads, viewRadio } from './review.mjs';
import { openAll, update, withReplies } from './review-reading.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @typedef {import('@playwright/test').Locator} Locator */

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-open-threads');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/**
 * The block, with something done between the two steps of its nth evaluate: Playwright finds the element, then runs the
 * function on it. @param {Locator} block @param {number} nth @param {() => Promise<void>} between
 */
function interrupted(block, nth, between) {
  let n = 0;
  const evaluate = async (/** @type {any} */ act, /** @type {any} */ arg) => {
    if (++n !== nth) return block.evaluate(act, arg);
    const found = /** @type {import('@playwright/test').ElementHandle} */ (await block.elementHandle());
    await between();
    expect(await found.evaluate((b) => b.isConnected), 'the block found first has left the page').toBe(false);
    return found.evaluate(act, arg);
  };
  const of = (/** @type {any} */ b, /** @type {string} */ k) => {
    if (k === 'evaluate') return evaluate;
    return typeof b[k] === 'function' ? b[k].bind(b) : b[k];
  };
  return { block: /** @type {Locator} */ (new Proxy(block, { get: of })), ran: () => n >= nth };
}

const TEXT = 'One.\nTwo, to be cut.\nThree.';

for (const ids of [undefined, ['critic-1']])
  test(`#2912 openThreads opens ${ids ? 'the thread it names' : 'every thread'} as an older revision’s comments land`, async ({ page }) => {
    const r = await room.open(page, `Opened as they land, ${ids ? 'by name' : 'all'}`, { content: TEXT });
    const comments = [
      { line: 2, text: 'Why cut it?' },
      { line: 2, text: 'And what replaces it?' },
    ];
    expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
    await r.reviseTo('One.\nThree.', TEXT);
    await synced(page, room.app);
    await viewRadio(r.block, 'Lines').click();
    const read = await holdAnswers(page, '**/review?*', (q) => q.url().endsWith('revision=1'));
    await r.block.locator('.rv-revision').click();
    await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
    await read.fetched;
    const reply = (/** @type {string} */ id) => r.block.locator(`[data-thread="${id}"] [data-reply]`);
    await expect(r.block.locator('.rv-one')).toHaveCount(2);

    const cut = interrupted(r.block, 1, async () => {
      read.release();
      await expect(r.block.getByText('Loading comments')).toHaveCount(0);
    });
    await openThreads(cut.block, ids);
    expect(cut.ran(), 'the read landed in between').toBe(true);
    await expect(reply('critic-1')).toBeVisible();
    await expect(reply('critic-2')).toHaveCount(ids ? 0 : 1);
    expect(await page.evaluate(() => document.activeElement === document.body), 'focus is as if no one had pressed').toBe(true);

    await openThreads(r.block, ids);
    await expect(reply('critic-1'), 'open already, it stays open').toBeVisible();
  });

test('#2912 openAll shows a long thread whole as the review is drawn again', async ({ page }) => {
  const r = await room.open(page, 'Unfolded as it’s drawn', { content: TEXT });
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 2, text: 'Why cut it?' }] })).ok).toBe(true);
  await update(r, { threads: r.itemOf().block.threads.map((/** @type {any} */ t) => withReplies(t, 5)) });
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await expect(r.block.locator('.rv-one')).toHaveCount(1);
  // Its first evaluate opens the thread, and its second shows the folded replies.
  const cut = interrupted(r.block, 2, async () => {
    expect((await r.tools('perf').review_block({ blockId: r.blockId, comments: [{ line: 3, text: 'How much?' }] })).ok).toBe(true);
    await expect(r.block.locator('.rv-one')).toHaveCount(2);
  });
  await openAll(cut.block);
  expect(cut.ran(), 'it was drawn again in between').toBe(true);
  await expect(r.block.locator('[data-said]'), 'its first comment and every reply').toHaveCount(6);
});
