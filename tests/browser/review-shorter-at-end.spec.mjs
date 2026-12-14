// #2213: a person at the end of the conversation still sees the review when a revision makes it shorter. Its finished
// comments leave the draft, about a screen’s height of them, and the transcript keeps the room what shrank at its end had
// (view-state.mjs), so nothing moves under the pointer: kept whole, that room was all they saw.

import { expect, test } from '@playwright/test';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { draftAt, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-shorter-at-end');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** To the end of the conversation, or of the panel, which the view then follows. @param {any} page @param {any} block */
async function toEnd(page, block) {
  await settled(page);
  await page.evaluate(() => {
    for (const s of [document.scrollingElement, document.querySelector('.sp-body')]) s?.scrollTo(0, s.scrollHeight);
  });
  await settled(page);
  await expect(page.locator('.transcript', { has: block }), 'at the end').toHaveAttribute('data-view-mode', 'following');
}
const submitIn = (/** @type {any} */ block) => block.getByRole('button', { name: 'Submit review', exact: true });
const heightOf = (/** @type {any} */ el) => el.evaluate((/** @type {Element} */ n) => n.getBoundingClientRect().height);

for (const topic of [false, true])
  test(`${topic ? 'in a topic thread' : 'in the conversation'}, at its end, each revision leaves the review’s controls in sight, though its comments go`, async ({
    page,
  }) => {
    const r = await room.open(page, `Shorter${topic ? ', topic' : ''}`, { topic, revisions: 3 });
    await toEnd(page, r.block);
    for (let n = 4; n <= 6; n++) {
      await r.round();
      await settled(page);
      await expect(r.block.locator('.rv-revision')).toContainText(`Revision ${n}`);
      await expect(submitIn(r.block), `revision ${n}`).toBeInViewport({ ratio: 1 });
      await expect(page.locator('.transcript', { has: r.block }), 'still at the end').toHaveAttribute('data-view-mode', 'following');
    }
  });

test('full screen, and on the way back from it, the controls stay in sight over a revision', async ({ page }) => {
  const r = await room.open(page, 'Shorter, full screen', { revisions: 3 });
  await toEnd(page, r.block);
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await r.round();
  await settled(page);
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 4');
  await expect(submitIn(r.block)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await settled(page);
  await expect(r.block).toBeInViewport();
});

test('a review that ends up shorter than the view is all in sight', async ({ page }) => {
  const content = 'One.\nTwo.\nThree.';
  const r = await room.open(page, 'Shorter than the view', { content });
  const comments = Array.from({ length: 24 }, (_, i) => ({ line: 1 + (i % 3), text: `Point ${i}: say why.` }));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
  await synced(page, room.app);
  await toEnd(page, r.block);
  const view = page.viewportSize()?.height ?? 0;
  expect(await heightOf(r.block)).toBeGreaterThan(view);
  // The person settles each, and the next revision takes them out of the draft.
  const threads = r.itemOf().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' }));
  arrange.setItem(room.app.rt, r.where, r.itemOf().id, { block: { ...r.itemOf().block, threads } });
  await r.reviseTo(`${content}\nFour.`, content);
  await synced(page, room.app);
  await settled(page);
  expect(await heightOf(r.block)).toBeLessThan(view / 2);
  await expect(r.block).toBeInViewport({ ratio: 1 });
});

test('typing in the composer, or in a comment box, goes on in sight as the review gets shorter', async ({ page }) => {
  const r = await room.open(page, 'Shorter while typing', { revisions: 3 });
  await toEnd(page, r.block);
  const composer = page.locator('#composer-input');
  await composer.click();
  await page.keyboard.type('A word ');
  await r.round();
  await settled(page);
  await page.keyboard.type('more');
  await expect(composer).toHaveValue('A word more');
  await expect(submitIn(r.block)).toBeInViewport({ ratio: 1 });
  // A comment on the draft’s last line, at its end.
  await viewRadio(r.block, 'Lines').click();
  await toEnd(page, r.block);
  await r.block.locator('.g-mark[data-line]').last().click();
  await page.keyboard.type('Half a ');
  await r.round();
  await settled(page);
  await page.keyboard.type('thought');
  const box = r.block.locator('textarea');
  await expect(box).toHaveValue('Half a thought');
  await expect(box).toBeInViewport({ ratio: 1 });
});

test('with the pointer moved onto Submit, it’s still under the pointer once the review is shorter', async ({ page }) => {
  const r = await room.open(page, 'Shorter under the pointer', { revisions: 3 });
  await toEnd(page, r.block);
  const at = await submitIn(r.block).boundingBox();
  if (!at) throw new Error('Submit has no box.');
  const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
  await page.mouse.move(x, y);
  await r.round();
  await settled(page);
  const under = await page.evaluate(([px, py]) => document.elementFromPoint(px, py)?.closest('button')?.textContent, [x, y]);
  expect(under).toBe('Submit review');
});

test('another block that gets much shorter at the end stays in sight: a long form, and an app', async ({ page }) => {
  const r = await room.open(page, 'Other blocks', { content: draftAt(1) });
  const author = r.tools('author');
  const last = page.locator('#main > [data-key]').last();
  const inSight = async (/** @type {string} */ what, /** @type {number} */ was) => {
    await synced(page, room.app);
    await settled(page);
    expect(await heightOf(last), `${what} got shorter`).toBeLessThan(was / 2);
    const end = await last.evaluate((n) => n.getBoundingClientRect().bottom);
    expect(end, `${what} ends in the lower half of the view`).toBeGreaterThan((page.viewportSize()?.height ?? 0) / 2);
  };
  const fields = Array.from({ length: 16 }, (_, i) => ({ id: `f${i}`, kind: 'text', label: `Field ${i}`, help: 'Say it in a word or two.' }));
  const form = { id: 'long', type: 'form', version: 1, title: 'A long form', fallback: 'x', fields };
  expect(author.show_block({ block: form }).ok).toBe(true);
  await synced(page, room.app);
  await toEnd(page, r.block);
  let was = await heightOf(last);
  expect((await author.update_block({ block: { ...form, fields: fields.slice(0, 1) } })).ok).toBe(true);
  await inSight('the form', was);
  const app = (/** @type {number} */ px) => ({ id: 'tall', title: 'Tall', code: `<main style="height:${px}px">Tall</main>` });
  expect(author.show_app(app(900)).ok).toBe(true);
  await synced(page, room.app);
  await expect(last.locator('iframe.app-iframe[data-sized="1"]')).toHaveCount(1);
  await toEnd(page, r.block);
  was = await heightOf(last);
  expect(author.update_app(app(80)).ok).toBe(true);
  await expect(last.locator('iframe.app-iframe[data-sized="1"]')).toHaveCount(1);
  await expect.poll(() => heightOf(last)).toBeLessThan(was / 2);
  await inSight('the app', was);
});

test('at the end, a review that loses under half the view stays where it is, and one that loses more brings the end back', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const lines = Array.from({ length: 60 }, (_, i) => `Line ${i} of it.`);
  for (const [cut, stays] of /** @type {[number, boolean][]} */ ([
    [8, true],
    [20, false],
  ])) {
    // A page already open may not have heard of the next conversation yet, with the server’s events late.
    await page.goto('about:blank');
    const r = await room.open(page, `Loses ${cut} lines`, { content: lines.join('\n\n') });
    await viewRadio(r.block, 'Preview').click();
    await toEnd(page, r.block);
    await page.mouse.move(5, 5);
    const line = r.block.getByText('Line 35 of it.', { exact: true });
    const topOf = () => line.evaluate((n) => n.getBoundingClientRect().top);
    const [was, height] = [await topOf(), await heightOf(r.block)];
    await r.reviseTo(lines.slice(0, -cut).join('\n\n'), lines.join('\n\n'));
    await synced(page, room.app);
    await settled(page);
    const lost = height - (await heightOf(r.block));
    expect(lost < 450, `${lost} px of the view’s 900 lost`).toBe(stays);
    const moved = Math.abs((await topOf()) - was);
    if (stays) expect(moved, 'it stays').toBeLessThan(2);
    else await expect(submitIn(r.block), 'the end is in sight').toBeInViewport({ ratio: 1 });
  }
});
