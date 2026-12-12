// #2217: a press on a thread’s line draws that thread alone, and everything a redraw of the review does holds there too:
// what’s in its comments is drawn, the line stays under the pointer at the end of a conversation, and a thread the
// person wrote in stays open once their draft is gone. Found in the internal review of #2259.

import { expect, test } from '@playwright/test';
import { writeAsset } from '../../server/assets.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-one-line-press');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const threadOf = (/** @type {any} */ r, /** @type {string} */ id) => r.block.locator(`[data-thread="${id}"]`);
const lineOf = (/** @type {any} */ r, /** @type {string} */ id) => threadOf(r, id).locator('.rv-one');
const topOf = (/** @type {any} */ el) => el.evaluate((/** @type {Element} */ n) => n.getBoundingClientRect().top);

test('math and diagrams are drawn in a comment opened by its line, opened again, and among the replies shown on request', async ({ page }) => {
  const r = await room.open(page, 'Drawn', { content: 'One.\nTwo.' });
  const rich = 'It costs $x^2$.\n\n```mermaid\ngraph TD\n  A-->B\n```';
  const say = (/** @type {any} */ c) => expect(r.tools('critic').review_block({ blockId: r.blockId, comments: [c] }).ok).toBe(true);
  say({ line: 1, text: rich });
  for (const text of ['A reply with $y^3$.', 'Two.', 'Three.', 'Four.']) say({ threadId: 'critic-1', text });
  await synced(page, room.app);
  for (const view of ['Preview', 'Lines']) {
    await viewRadio(r.block, view).click();
    if ((await lineOf(r, 'critic-1').getAttribute('aria-expanded')) === 'true') await lineOf(r, 'critic-1').click();
    for (let n = 0; n < 2; n++) {
      await lineOf(r, 'critic-1').click();
      await expect(threadOf(r, 'critic-1').locator('.katex').first(), `math in ${view}, time ${n + 1}`).toBeVisible();
      await expect(threadOf(r, 'critic-1').locator('figure.diagram iframe')).toHaveCount(1);
      await expect(threadOf(r, 'critic-1')).not.toContainText('$');
      if (n === 0) await lineOf(r, 'critic-1').click();
    }
  }
  await threadOf(r, 'critic-1').getByRole('button', { name: 'Show 2 more replies' }).click();
  await expect(threadOf(r, 'critic-1').locator('.c').nth(1).locator('.katex')).toBeVisible();
});

test('an asset a comment names is a link once its line is pressed', async ({ page }) => {
  const r = await room.open(page, 'An asset', { content: 'One.\nTwo.' });
  const { rt, store } = room.app;
  const of = { kind: 'write', room: r.thread.id, name: 'plan.md', bytes: Buffer.from('# Plan'), type: 'text/markdown', author: 'author' };
  const wrote = await writeAsset(store, rt.assets.roomBlobs(), of);
  const { id } = /** @type {any} */ (wrote);
  expect(id, JSON.stringify(wrote)).toBeTruthy();
  expect(r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 1, text: `See \`plan.md\`, which is ${id}.` }] }).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await lineOf(r, 'critic-1').click();
  await expect(threadOf(r, 'critic-1').locator('.c a')).toHaveCount(2);
});

test('full screen, a line stays where it was pressed', async ({ page }) => {
  const r = await room.open(page, 'Full screen press', {});
  const long = 'A sentence that says what’s wrong here. '.repeat(60);
  const last = r.itemOf().block.content.split('\n').length;
  expect(r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: last, text: long }] }).ok).toBe(true);
  await synced(page, room.app);
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await r.block.locator('.rv-full').evaluate((b) => b.scrollTo(0, b.scrollHeight));
  await settled(page);
  const was = await topOf(lineOf(r, 'critic-1'));
  await lineOf(r, 'critic-1').click();
  await settled(page);
  expect(Math.abs((await topOf(lineOf(r, 'critic-1'))) - was)).toBeLessThan(2);
  await expect(r.block.locator('.rv-full')).toBeVisible();
});

for (const topic of [false, true])
  test(`at the end of ${topic ? 'a thread’s panel' : 'a conversation'}, a line stays where it was pressed, opened, with its replies shown, and closed`, async ({
    page,
  }) => {
    const r = await room.open(page, `At the end${topic ? ', topic' : ''}`, { topic });
    const long = 'A sentence that says what’s wrong here, and what would put it right. '.repeat(40);
    const last = r.itemOf().block.content.split('\n').length;
    const say = (/** @type {any} */ c) => expect(r.tools('critic').review_block({ blockId: r.blockId, comments: [c] }).ok).toBe(true);
    say({ line: last, text: long });
    for (let i = 1; i <= 20; i++) say({ threadId: 'critic-1', text: `Reply ${i}. ${long.slice(0, 300)}` });
    await synced(page, room.app);
    await settled(page);
    await page.evaluate(() => {
      for (const s of [document.scrollingElement, document.querySelector('.sp-body')]) s?.scrollTo(0, s.scrollHeight);
    });
    await settled(page);
    await expect(page.locator('.transcript', { has: r.block }), 'at the end').toHaveAttribute('data-view-mode', 'following');
    const line = lineOf(r, 'critic-1');
    const was = await topOf(line);
    await line.click();
    await settled(page);
    expect(Math.abs((await topOf(line)) - was), 'opened').toBeLessThan(2);
    const more = threadOf(r, 'critic-1').getByRole('button', { name: 'Show 18 more replies' });
    await more.scrollIntoViewIfNeeded();
    await settled(page);
    const first = threadOf(r, 'critic-1').locator('.c').first();
    const at = await topOf(first);
    await more.click();
    await settled(page);
    expect(Math.abs((await topOf(first)) - at), 'its replies shown').toBeLessThan(2);
    await expect(threadOf(r, 'critic-1').locator('.c').nth(1)).toBeFocused();
    await expect(threadOf(r, 'critic-1').locator('.c').nth(1), 'the first of them in sight').toBeInViewport();
    await line.scrollIntoViewIfNeeded();
    await settled(page);
    await line.click();
    await settled(page);
    await expect(line, 'closed, and in sight').toBeInViewport();
  });

test('a thread the person’s draft held open stays open once the draft is deleted, after a reload too', async ({ page }) => {
  const r = await room.open(page, 'Draft deleted', { content: 'One.\nTwo.' });
  expect(r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: 1, text: 'Why?' }] }).ok).toBe(true);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await lineOf(r, 'critic-1').click();
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Reply/ })
    .click();
  await page.keyboard.type('Because.');
  await page.keyboard.press('Control+Enter');
  await page.reload();
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Delete/ })
    .click();
  await expect(threadOf(r, 'critic-1').locator('.status-tag.draft')).toHaveCount(0);
  await expect(lineOf(r, 'critic-1')).toHaveAttribute('aria-expanded', 'true');
  await expect(threadOf(r, 'critic-1').locator('.c')).toHaveCount(1);
});
