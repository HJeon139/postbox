// Which view a review opens in (#179): Preview for a Markdown draft, revised or not, until the person chooses another.
// Changes shows what a revision changed, when they ask for it.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-opens');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const opensIn = (/** @type {any} */ block, /** @type {string} */ view) => expect(viewRadio(block, view)).toHaveAttribute('aria-checked', 'true');

test('a revised Markdown review opens in Preview, and Changes is there to press', async ({ page }) => {
  const r = await room.open(page, 'Opens revised', { revisions: 3, chosen: false });
  await opensIn(r.block, 'Preview');
  await expect(r.block.locator('.rv-preview')).toBeVisible();
  await viewRadio(r.block, 'Changes').click();
  await expect(r.block.locator('.rv-line.add')).not.toHaveCount(0);
});

test('the view the person chose comes back after a reload, on the next revision too', async ({ page }) => {
  const r = await room.open(page, 'Chosen', { revisions: 2, chosen: false });
  await viewRadio(r.block, 'Changes').click();
  await page.reload();
  await synced(page, room.app);
  await opensIn(r.block, 'Changes');
  await page.goto('about:blank');
  await r.to(3);
  await page.goto(`${room.app.origin}/#/t/${r.thread.id}`);
  await synced(page, room.app);
  await opensIn(r.block, 'Changes');
  await viewRadio(r.block, 'Preview').click();
  await page.reload();
  await synced(page, room.app);
  await opensIn(r.block, 'Preview');
});

test('a press on a picture in Preview of a revised review opens Lines, not Changes', async ({ page }) => {
  const r = await room.open(page, 'Pressed', { revisions: 2, chosen: false });
  await opensIn(r.block, 'Preview');
  await r.block.locator('.rv-preview img.md-img').first().click();
  await opensIn(r.block, 'Lines');
  await expect(r.block.getByRole('textbox', { name: /^Comment on line/ })).toBeFocused();
  // They chose a line, not a view: the review opens in Preview again.
  await page.reload();
  await synced(page, room.app);
  await opensIn(r.block, 'Preview');
});

test('a revised code review, which has no Preview, opens on its changes', async ({ page }) => {
  const r = await room.open(page, 'Code', { content: 'One.' });
  const code = { id: `code-${r.thread.id}`, type: 'review', version: 1, title: 'a.js', fallback: 'a.js', format: 'code', language: 'js' };
  expect(r.tools('author').show_block({ block: { ...code, content: 'let a = 1;' } }).ok).toBe(true);
  expect((await r.tools('author').update_block({ block: { ...code, content: 'let a = 2;', previous: 'let a = 1;' } })).ok).toBe(true);
  await page.reload();
  await synced(page, room.app);
  await opensIn(page.locator('[data-block-item]', { hasText: 'a.js' }), 'Changes');
});
