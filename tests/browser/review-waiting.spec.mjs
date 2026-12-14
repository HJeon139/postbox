// What waits on the person in a review, and the way to it from its controls (designs/review-cases.md, “What needs you,
// and Approve”, rows 3.1 to 3.7, 3.18 and 3.22). Each count is of what they can settle: open comments, and their own the
// review’s agent addressed.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-waiting');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const TEXT = Array.from({ length: 60 }, (_, i) => `Line ${i + 1} says so.`).join('\n\n');
const at = (/** @type {number} */ n) => 2 * n - 1;
const waiting = (/** @type {any} */ r) => r.block.getByRole('button', { name: /^\d+ (open|of yours addressed)/ });
const menu = (/** @type {any} */ page) => page.getByRole('menu', { name: 'Open comments, and yours addressed' });

/** Open: critic’s on line 2 and the person’s on line 50. Addressed: the person’s on 30 and 40, and critic’s on 4. */
async function asked(/** @type {import('@playwright/test').Page} */ page, /** @type {string} */ title) {
  const r = await room.open(page, title, { content: TEXT });
  const { rt } = room.app;
  const mine = [30, 40, 50].map((n) => ({ line: at(n), text: `Yours on ${n}.` }));
  await rt.act(r.where, r.itemOf().id, 'submit', { verdict: 'comment', comments: mine });
  const theirs = [2, 4].map((n) => ({ line: at(n), text: `Critic on ${n}.` }));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: theirs })).ok).toBe(true);
  const open = new Set(['Yours on 50.', 'Critic on 2.']);
  const { id, content, threads } = r.itemOf().block;
  const sent = threads.map((/** @type {any} */ t) => (open.has(t.comments[0].text) ? t : { ...t, status: 'resolved' }));
  const block = { id, type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown', content, threads: sent };
  expect((await r.tools('author').update_block({ block })).ok).toBe(true);
  await synced(page, room.app);
  return r;
}

test('3.1, 3.3 the controls start with what waits on the person, others’ addressed comments left out', async ({ page }) => {
  const r = await asked(page, 'Counts');
  await expect(waiting(r)).toHaveText('2 open, 2 of yours addressed');
  const first = await r.block.locator('.review-bar button').first().textContent();
  expect(first).toBe('2 open, 2 of yours addressed');
  // Each part only when there are any, changing as the person settles them.
  for (const n of [30, 40])
    await room.app.rt.act(r.where, r.itemOf().id, '@status', {
      threadId: r.itemOf().block.threads.find((/** @type {any} */ t) => t.line === at(n)).id,
      status: 'resolved',
    });
  await synced(page, room.app);
  await expect(waiting(r)).toHaveText('2 open');
});

test('3.2 with neither, there’s no button', async ({ page }) => {
  const r = await room.open(page, 'None', { content: TEXT });
  await expect(r.block.getByRole('button', { name: 'Submit review' })).toBeVisible();
  await expect(waiting(r)).toHaveCount(0);
});

test('3.4, 3.7 the menu lists them, the person’s own first, and works by keyboard', async ({ page }) => {
  const r = await asked(page, 'Menu');
  await waiting(r).focus();
  await page.keyboard.press('Enter');
  await expect(menu(page).locator('.label')).toHaveText(['Open', 'Yours, addressed']);
  await expect(menu(page).getByRole('menuitem')).toHaveText([
    `You · line ${at(50)}Yours on 50.`,
    `critic · line ${at(2)}Critic on 2.`,
    `You · line ${at(30)}Yours on 30.`,
    `You · line ${at(40)}Yours on 40.`,
  ]);
  await page.keyboard.press('ArrowDown');
  await expect(menu(page).getByRole('menuitem').nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu(page)).toHaveCount(0);
  await expect(waiting(r)).toBeFocused();
});

for (const from of ['Preview', 'Lines', 'an older revision', 'full screen'])
  test(`3.5 a row picked from ${from} opens its comment, in view, with focus on its line`, async ({ page }) => {
    const r = await asked(page, `Goes, from ${from}`);
    if (from === 'Lines') await viewRadio(r.block, 'Lines').click();
    if (from === 'full screen') await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
    if (from === 'an older revision') {
      await r.reviseTo(`${TEXT}\n\nThe end.`, TEXT);
      await synced(page, room.app);
      await r.block.locator('.rv-revision').click();
      await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
      await expect(r.block.getByRole('button', { name: 'Back to revision 2' })).toBeVisible();
      await expect(r.block.locator('.block-foot button'), 'read-only: no verdict, no Submit and no Dismiss').toHaveCount(1);
    }
    await waiting(r).click();
    await menu(page)
      .getByRole('menuitem', { name: /Yours on 30/ })
      .click();
    await settled(page);
    const line = r.block.locator('.rv-one', { hasText: `line ${at(30)}` });
    await expect(line).toHaveAttribute('aria-expanded', 'true');
    await expect(line).toBeFocused();
    await expect(line).toBeInViewport();
    await expect(r.block.locator('.rv-thread .c', { hasText: 'Yours on 30.' })).toBeInViewport();
    await expect(r.block.getByRole('button', { name: /^Back to revision/ })).toHaveCount(0);
  });

test('3.5 a comment longer than the window, picked in full screen, has its line in view', async ({ page }) => {
  const r = await room.open(page, 'Longer than the window', { content: TEXT });
  const text = 'A paragraph of it.\n\n'.repeat(80);
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ line: at(30), text }] })).ok).toBe(true);
  await synced(page, room.app);
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await waiting(r).click();
  await menu(page).getByRole('menuitem').click();
  await settled(page);
  await expect(r.block.locator('.rv-one')).toBeFocused();
  await expect(r.block.locator('.rv-one')).toBeInViewport();
});

for (const [width, height] of [
  [1440, 900],
  [375, 600],
])
  test(`3.6 the menu of 150 scrolls within its height, off its button (${width} × ${height} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const r = await room.open(page, `Many at ${width}`, { content: TEXT });
    for (let k = 0; k < 3; k++) {
      const comments = Array.from({ length: 50 }, (_, i) => ({ line: at(i + 1), text: `Comment ${k}-${i}. ${'Words. '.repeat(40)}` }));
      expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
    }
    await synced(page, room.app);
    await waiting(r).click();
    await settled(page);
    const m = await menu(page).boundingBox();
    const b = await waiting(r).boundingBox();
    if (!m || !b) throw new Error('The menu or its button has no box.');
    expect(m.y >= b.y + b.height || m.y + m.height <= b.y, `menu ${m.y}–${m.y + m.height}, button ${b.y}–${b.y + b.height}`).toBe(true);
    expect(m.y).toBeGreaterThanOrEqual(0);
    expect(m.y + m.height).toBeLessThanOrEqual(height);
    expect(await menu(page).evaluate((el) => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
  });

test('3.18, 3.19 Approve says what else it settles before it’s sent, and then settles it', async ({ page }) => {
  const r = await asked(page, 'Approve');
  const says = r.block.locator('.review-bar').getByText('Approve also resolves your 2 addressed comments');
  await expect(says).toHaveCount(0);
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(says).toBeVisible();
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(waiting(r)).toHaveText('2 open');
  await expect(says).toHaveCount(0);
});

test('3.18, 3.20 a comment of theirs they reply in isn’t counted among those Approve resolves', async ({ page }) => {
  const r = await asked(page, 'Approve, replying');
  const bar = r.block.locator('.review-bar');
  await viewRadio(r.block, 'Lines').click();
  await r.block.getByRole('radio', { name: 'Approve' }).click();
  await expect(bar).toContainText('Approve also resolves your 2 addressed comments');
  // What they sent is open on the page.
  await r.block.getByRole('button', { name: `Reply in your thread on line ${at(30)}` }).click();
  await page.keyboard.type('One more thing.');
  await page.keyboard.press('Control+Enter');
  await expect(bar).toContainText('Approve also resolves your addressed comment');
  await r.block.getByRole('button', { name: `Reply in your thread on line ${at(40)}` }).click();
  await page.keyboard.type('And here.');
  await expect(bar, 'as they type').not.toContainText('Approve also');
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(waiting(r)).toHaveText('2 open, 2 of yours addressed');
});

test('3.22 a closed review has no such button', async ({ page }) => {
  const r = await asked(page, 'Closed');
  await r.reviseTo(`${TEXT}\n\nThe end.`, TEXT);
  await synced(page, room.app);
  await expect(waiting(r)).toBeVisible();
  await r.block.getByRole('button', { name: 'Dismiss' }).click();
  await expect(r.block.getByRole('button', { name: 'Submit review' })).toHaveCount(0);
  await expect(waiting(r)).toHaveCount(0);
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
  await expect(r.block.getByRole('button', { name: 'Back to revision 2' })).toBeVisible();
  await expect(waiting(r), 'nor on an older revision').toHaveCount(0);
});
