// A finished comment leaves the draft, and what the person is in the middle of stays (designs/review-cases.md, “What
// needs you, and Approve”, rows 3.8 to 3.11, 3.14, 3.17, 3.23, 3.26 and 3.27).

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-settled');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const TEXT = 'One.\nTwo.\nThree.\nFour.\nFive.';
const threadOf = (/** @type {any} */ b, /** @type {string} */ id) => b.locator(`[data-thread="${id}"]`);
const lineOf = (/** @type {any} */ b, /** @type {string} */ id) => threadOf(b, id).locator('.rv-one');
const waiting = (/** @type {any} */ b) => b.locator('.rv-waiting');

/** A review in Lines with critic’s comments on its first lines. */
async function commented(/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ title, n = 3, content = TEXT) {
  const r = await room.open(page, title, { content });
  const comments = Array.from({ length: n }, (_, i) => ({ line: i + 1, text: `Why ${i + 1}?` }));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  const critic = async (/** @type {any} */ args) => {
    const said = await r.tools('critic').review_block({ blockId: r.blockId, ...args });
    expect(said.ok, said.message).toBe(true);
  };
  return { ...r, critic };
}

test('3.8, 3.9, 3.23 Resolve changes the tag, the buttons and the count here and in a second tab; the next revision takes it off both', async ({
  page,
  context,
}) => {
  const r = await commented(page, 'Two tabs');
  const other = await context.newPage();
  await other.goto(page.url());
  await synced(other, room.app);
  const there = other.locator(`[data-block-item="${r.itemOf().id}"]`);
  await expect(waiting(there)).toHaveText('3 open');
  await lineOf(r.block, 'critic-1').click();
  await threadOf(r.block, 'critic-1')
    .getByRole('button', { name: /^Resolve/ })
    .click();
  for (const b of [r.block, there]) {
    await expect(waiting(b)).toHaveText('2 open');
    await expect(lineOf(b, 'critic-1')).toContainText('Resolved');
  }
  await expect(lineOf(r.block, 'critic-1')).toHaveAttribute('aria-expanded', 'true');
  await expect(threadOf(r.block, 'critic-1').getByRole('button', { name: /^Reopen/ })).toBeVisible();
  await r.reviseTo(`${TEXT}\nSix.`, TEXT);
  for (const b of [r.block, there]) await expect(threadOf(b, 'critic-1')).toHaveCount(0);
  await expect(threadOf(r.block, 'critic-2')).toHaveCount(1);
  await other.close();
});

for (const what of ['an unsent draft', 'words set aside for another box'])
  test(`3.10 a comment its starter resolves with ${what} of the person’s in it stays, with its old text, until they’re dropped`, async ({ page }) => {
    const r = await commented(page, `Kept, ${what}`);
    await lineOf(r.block, 'critic-1').click();
    const reply = threadOf(r.block, 'critic-1').getByRole('button', { name: /^Reply/ });
    await reply.click();
    await page.keyboard.type('Because.');
    if (what === 'an unsent draft') await page.keyboard.press('Control+Enter');
    else await r.block.getByRole('button', { name: 'Comment on line 5' }).click();
    await r.critic({ resolve: ['critic-1'] });
    await r.reviseTo(TEXT.replace('One.\n', ''), TEXT);
    await synced(page, room.app);
    await expect(threadOf(r.block, 'critic-1').locator('.rv-old')).toHaveText('One.');
    if (what === 'an unsent draft')
      await threadOf(r.block, 'critic-1')
        .getByRole('button', { name: /^Delete/ })
        .click();
    else {
      await reply.click();
      await expect(threadOf(r.block, 'critic-1').getByRole('textbox')).toHaveValue('Because.');
      await page.keyboard.press('Escape');
    }
    await expect(threadOf(r.block, 'critic-1')).toHaveCount(0);
  });

test('3.11 as others’ comments above leave the draft, the line the person reads doesn’t move', async ({ page }) => {
  const text = Array.from({ length: 80 }, (_, i) => `Line ${i + 1}.`).join('\n');
  const r = await commented(page, 'Left above', 10, text);
  for (const id of ['critic-1', 'critic-2']) await lineOf(r.block, id).click();
  const read = r.block.locator('.g-mark[data-line="50"]');
  await read.evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await settled(page);
  const top = () => read.evaluate((el) => el.getBoundingClientRect().top);
  const was = await top();
  await r.critic({ resolve: Array.from({ length: 10 }, (_, i) => `critic-${i + 1}`) });
  await r.reviseTo(`${text}\nThe end.`, text);
  await synced(page, room.app);
  await settled(page);
  await expect(r.block.locator('.rv-thread')).toHaveCount(0);
  expect(Math.abs((await top()) - was)).toBeLessThanOrEqual(1);
});

test('3.14, 3.17 replies in three finished comments, sent, open all three in the draft; one whose text is gone isn’t marked on its line', async ({ page }) => {
  const r = await commented(page, 'Three replies');
  await r.critic({ resolve: ['critic-1', 'critic-2', 'critic-3'] });
  const revised = `${TEXT.replace('Two.', 'Second.')}\nSix.`;
  await r.reviseTo(revised, TEXT);
  await synced(page, room.app);
  for (const id of ['critic-1', 'critic-2', 'critic-3']) {
    await r.block.locator('.rv-revision').click();
    await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
    await expect(r.block.getByRole('button', { name: /^Back to revision/ })).toBeVisible();
    if ((await lineOf(r.block, id).getAttribute('aria-expanded')) !== 'true') await lineOf(r.block, id).click();
    await threadOf(r.block, id)
      .getByRole('button', { name: /^Reply/ })
      .click();
    await page.keyboard.type(`Again, ${id}.`);
    await page.keyboard.press('Control+Enter');
  }
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(waiting(r.block)).toHaveText('3 open');
  for (const id of ['critic-1', 'critic-2', 'critic-3']) await expect(lineOf(r.block, id)).toHaveAttribute('aria-expanded', 'true');
  await expect(viewRadio(r.block, 'Lines')).toHaveAttribute('aria-checked', 'true');
  await expect(threadOf(r.block, 'critic-2')).toContainText('Its text changed');
  const marked = await r.block.locator('.rv-line.marked .g-mark').evaluateAll((els) => els.map((el) => el.dataset.line));
  expect(marked).toEqual(['1', '3']);
});

test('3.13 a comment resolved before its text went is reopened from its revision: open in the draft, with its old text, and counted', async ({ page }) => {
  const r = await commented(page, 'Reopened');
  await r.critic({ resolve: ['critic-2'] });
  await r.reviseTo(TEXT.replace('Two.', 'Second.'), TEXT);
  await synced(page, room.app);
  await expect(waiting(r.block)).toHaveText('2 open');
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
  await lineOf(r.block, 'critic-2').click();
  await threadOf(r.block, 'critic-2')
    .getByRole('button', { name: /^Reopen/ })
    .click();
  await expect(r.block.getByRole('button', { name: /^Back to revision/ })).toHaveCount(0);
  await expect(waiting(r.block)).toHaveText('3 open');
  await expect(threadOf(r.block, 'critic-2').locator('.rv-old')).toHaveText('Two.');
  await expect(threadOf(r.block, 'critic-2').getByRole('textbox')).toHaveCount(0);
});

test('3.26 the 30-revision review, settled, is under 5,000 px in Preview at 1440 px', async ({ page }) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  const r = await room.open(page, 'Thirty', { revisions: 30, settled: true });
  await viewRadio(r.block, 'Preview').click();
  await settled(page);
  expect((await r.block.boundingBox())?.height).toBeLessThan(5000);
});

test('3.27 950 finished comments, near the cap: none is drawn in the draft, and an older revision draws only its own', async ({ page }) => {
  test.setTimeout(60_000);
  const text = Array.from({ length: 50 }, (_, i) => `Line ${i + 1}.`).join('\n');
  const r = await room.open(page, 'A thousand', { content: text });
  let was = text;
  for (let k = 0; k < 19; k++) {
    const before = r.itemOf().block.threads?.length ?? 0;
    const comments = Array.from({ length: 50 }, (_, i) => ({ line: i + 1, text: `Round ${k}, ${i}.` }));
    expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
    const ids = r
      .itemOf()
      .block.threads.slice(before)
      .map((/** @type {any} */ t) => t.id);
    const done = await r.tools('critic').review_block({ blockId: r.blockId, resolve: ids });
    expect(done.ok, done.message).toBe(true);
    const next = `${was}\nMore ${k}.`;
    await r.reviseTo(next, was);
    was = next;
  }
  await synced(page, room.app);
  expect(r.itemOf().block.threads.length).toBe(950);
  await expect(r.block.locator('.rv-thread')).toHaveCount(0);
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: /^Revision 3 / }).click();
  await expect(r.block.locator('.rv-thread')).toHaveCount(50);
});
