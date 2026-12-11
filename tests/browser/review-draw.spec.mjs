// How a review draws the person’s draft and its Lines on the many-revision fixture (tests/browser/review-rounds.mjs): a
// draft comment renders its Markdown (#2210), and the diff’s + and − leave 3- and 4-digit line numbers whole, on lines
// and on the rows and items a table or list puts in the gutter (#2212). Moved from review-stability.spec.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-draw');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

test('the person’s draft comment renders its Markdown and newlines, as a sent one does', async ({ page }) => {
  const r = await room.open(page, 'Draft Markdown', { revisions: 10 });
  await viewRadio(r.block, 'Lines').click();
  await r.block.locator('.g-mark[data-line="3"]').click();
  await page.keyboard.insertText('Line one with **bold**\n\n- item a\n- item b');
  await page.keyboard.press('Control+Enter');
  const draft = r.block.locator('.rv-thread', { has: page.locator('.status-tag.draft') });
  await expect.soft(draft.locator('strong'), 'bold, drawn').toHaveText('bold');
  await expect.soft(draft.locator('li'), 'a list, an item a line').toHaveText(['item a', 'item b']);
  await expect.soft(draft, 'no Markdown left showing').not.toContainText('**');
});

/**
 * The line numbers of 3 digits or more in a block’s Lines that the diff’s sign covers, and how many it checked, by
 * kind: a line’s gutter, and the gutter a table row or list item puts in the gutter column (g-abs).
 */
const signClashes = (block) =>
  block.evaluate((b) => {
    const checked = { line: 0, unit: 0 };
    const clashes = [];
    const lines = [...b.querySelectorAll('.rv-line.add > .g-ln, .rv-line.del > .g-ln')];
    const units = [...b.querySelectorAll(':is(.rv-u.add, .rv-u.mod, .rv-u.del) > .g-abs, :is(.rv-u.add, .rv-u.mod, .rv-u.del) > :first-child > .g-abs')];
    for (const ln of [...lines, ...units]) {
      const n = ln.querySelector('.g-mark')?.firstChild ?? [...ln.childNodes].find((c) => c.nodeType === Node.TEXT_NODE);
      if (!n || !/^\d{3,}$/.test(n.textContent ?? '')) continue;
      checked[ln.classList.contains('g-abs') ? 'unit' : 'line']++;
      const range = document.createRange();
      range.selectNodeContents(n);
      const sign = getComputedStyle(ln, '::before');
      const ctx = /** @type {CanvasRenderingContext2D} */ (document.createElement('canvas').getContext('2d'));
      ctx.font = `${sign.fontWeight} ${sign.fontSize} ${sign.fontFamily}`;
      const signRight = ln.getBoundingClientRect().left + parseFloat(sign.left) + ctx.measureText(sign.content.replace(/"/g, '')).width;
      if (signRight > range.getBoundingClientRect().left) clashes.push(n.textContent);
    }
    return { checked, clashes };
  });

test('in Lines, the diff’s + and − leave a 3-digit line number whole', async ({ page }) => {
  // Revision 6 rewords paragraph 42, on line 109: the page opens on its diff in Lines.
  const r = await room.open(page, 'Wide numbers', { revisions: 6 });
  await expect(viewRadio(r.block, 'Lines')).toHaveAttribute('aria-checked', 'true');
  await expect(r.block.locator('.rv-line.add .g-mark', { hasText: /^\d{3}$/ })).not.toHaveCount(0);
  await settled(page);
  const { checked, clashes } = await signClashes(r.block);
  expect(checked.line, 'lines checked').toBeGreaterThan(0);
  expect(clashes, 'line numbers the sign covers').toEqual([]);
});

test('in Lines, the diff’s signs leave a 4-digit line number whole, on lines, list items and table rows', async ({ page }) => {
  // Past line 2,000: plain lines, then a list and a table, which Lines draws whole with a gutter per item and row.
  const prose = Array.from({ length: 1020 }, (_v, i) => `Line ${i + 1} of the long draft.`).join('\n\n');
  const was = `${prose}\n\n- First item\n- Second item\n\n| Name | Cost |\n|---|---|\n| Alpha | low |\n| Beta | high |`;
  const now = `${prose}\n\nA line added at the end.\n\n- First item\n- An item added\n- Second item\n\n| Name | Cost |\n|---|---|\n| Alpha | low |\n| Gamma | added |`;
  const r = await room.open(page, 'Four-digit numbers', { content: was });
  r.reviseTo(now, was);
  await synced(page, room.app);
  await r.block.getByRole('button', { name: 'Show changes', exact: true }).click();
  await expect(r.block.locator('.rv-line.add .g-mark', { hasText: /^\d{4}$/ })).not.toHaveCount(0);
  await settled(page);
  const { checked, clashes } = await signClashes(r.block);
  expect.soft(checked.line, 'lines checked').toBeGreaterThan(0);
  expect.soft(checked.unit, 'list items and table rows checked').toBeGreaterThan(1);
  expect(clashes, 'line numbers the sign covers').toEqual([]);
  // Whatever the font, a row’s or item’s number ends where a line’s does, so its sign has a line’s room beside it: within
  // the 1 px of the line gutter’s border, which a row’s has not.
  const rights = await r.block.evaluate((b) => {
    const right = (sel) => Math.round(/** @type {Element} */ (b.querySelector(sel)).getBoundingClientRect().right);
    return { line: right('.rv-line.add > .g-ln .g-mark'), unit: right(':is(.rv-u.add, .rv-u.mod) .g-abs .g-mark') };
  });
  expect(Math.abs(rights.unit - rights.line), `a row’s number ends at ${rights.unit}, a line’s at ${rights.line}`).toBeLessThanOrEqual(1);
});
