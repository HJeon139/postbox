// #2213: a person using the revision menu: switching views on an older revision, picking while a text is on its way, focus
// on its button, a reload, and the way back from the sidebar. What each revision shows is in review-revisions.spec.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { lineOf, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-revisions-use');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const menuOf = (/** @type {any} */ r) => r.block.locator('.rv-revision');
/** Opens a revision from the menu. @param {import('@playwright/test').Page} page @param {any} r @param {number} n */
async function openRevision(page, r, n) {
  await menuOf(r).click();
  await page
    .getByRole('menu', { name: 'Revisions' })
    .getByRole('menuitem', { name: new RegExp(`^Revision ${n}\\b`) })
    .click();
}

test('#2213 Preview and Lines both work on an older revision, and the view chosen there is the one on the way back', async ({ page }) => {
  const r = await room.open(page, 'Views on an older one', { revisions: 3 });
  await viewRadio(r.block, 'Lines').click();
  await openRevision(page, r, 1);
  await expect(menuOf(r)).toContainText('Revision 1');
  for (const [name, shown] of [
    ['Preview', '.rv-preview'],
    ['Lines', '.rv-doc'],
    ['Preview', '.rv-preview'],
  ]) {
    await viewRadio(r.block, name).click();
    await expect(viewRadio(r.block, name)).toHaveAttribute('aria-checked', 'true');
    await expect(viewRadio(r.block, name), 'with focus on it').toBeFocused();
    await expect(r.block.locator(shown)).toBeVisible();
    await expect(menuOf(r), 'still on the older one').toContainText('Revision 1');
  }
  await r.block.getByRole('button', { name: 'Back to revision 3', exact: true }).click();
  await expect(viewRadio(r.block, 'Preview')).toHaveAttribute('aria-checked', 'true');
});

/** Holds a revision’s text until it’s let go. @param {any} page @param {number} n */
async function slow(page, n) {
  let go = () => {};
  const held = new Promise((ok) => (go = () => ok(undefined)));
  let asked = false;
  await page.route(`**/revisions/${n}`, async (route) => {
    asked = true;
    await held;
    await route.continue();
  });
  const came = page.waitForResponse((/** @type {any} */ x) => x.url().endsWith(`/revisions/${n}`));
  const land = () => {
    go();
    return came;
  };
  return { asked: () => expect.poll(() => asked).toBe(true), land };
}

test('#2213 a text that comes late doesn’t replace the revision picked since, or take what the person is typing', async ({ page }) => {
  const r = await room.open(page, 'A slow text', { revisions: 4 });
  await viewRadio(r.block, 'Lines').click();
  let one = await slow(page, 1);
  await openRevision(page, r, 1);
  await one.asked();
  await openRevision(page, r, 3);
  await expect(menuOf(r)).toContainText('Revision 3');
  await one.land();
  await synced(page, room.app);
  await expect(menuOf(r), 'the one picked last').toContainText('Revision 3');
  await r.block.getByRole('button', { name: 'Back to revision 4', exact: true }).click();
  await page.unroute('**/revisions/1');
  one = await slow(page, 1);
  await openRevision(page, r, 1);
  await one.asked();
  // On with something else meanwhile: a comment.
  await r.block.locator(`.g-mark[data-line="${lineOf(4, 1)}"]`).click();
  await page.keyboard.type('Half a thought');
  await one.land();
  await synced(page, room.app);
  await page.keyboard.type(' that goes on');
  await expect(r.block.locator('textarea')).toHaveValue('Half a thought that goes on');
  await expect(r.block.locator('textarea')).toBeFocused();
  await expect(menuOf(r)).toContainText('Revision 4');
});

test('#2213 of two picks pressed by a screen reader, which sends no key or pointer, the newest opens', async ({ page }) => {
  const r = await room.open(page, 'Pressed', { revisions: 4 });
  const one = await slow(page, 1);
  // dispatchEvent finds the element and presses it in one step, so a redraw can’t come in between (#2912).
  const pick = async (/** @type {number} */ n) => {
    await menuOf(r).dispatchEvent('click');
    await page.getByRole('menuitem', { name: new RegExp(`^Revision ${n}\\b`) }).dispatchEvent('click');
  };
  await pick(1);
  await one.asked();
  await pick(3);
  await expect(menuOf(r)).toContainText('Revision 3');
  await one.land();
  await synced(page, room.app);
  await expect(menuOf(r)).toContainText('Revision 3');
});

test('#2213 an agent’s update while an older text is on its way doesn’t stop it', async ({ page }) => {
  const r = await room.open(page, 'Drawn meanwhile', { revisions: 3 });
  const one = await slow(page, 1);
  await openRevision(page, r, 1);
  await one.asked();
  await r.comment();
  await synced(page, room.app);
  await one.land();
  await expect(menuOf(r)).toContainText('Revision 1');
  await expect(menuOf(r)).toBeFocused();
});

test('#2213 the revision button keeps focus as its own words change, and Enter opens the menu', async ({ page }) => {
  const r = await room.open(page, 'Focus on the menu', { revisions: 3 });
  await menuOf(r).focus();
  await r.round();
  await synced(page, room.app);
  await expect(menuOf(r)).toContainText('Revision 4');
  await expect(menuOf(r), 'the same button, under its new name (#2241)').toBeFocused();
  // Its time alone, as a minute goes by.
  await menuOf(r).evaluate((b) => b.querySelector('.rv-when')?.replaceChildren(' · updated 1 min ago'));
  await r.comment();
  await synced(page, room.app);
  await expect(menuOf(r)).toContainText('just now');
  await expect(menuOf(r)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menu', { name: 'Revisions' })).toBeVisible();
});

test('#2213 a reload while an older revision is open loses no draft comment', async ({ page }) => {
  const r = await room.open(page, 'Reload on an older one', { revisions: 3 });
  await viewRadio(r.block, 'Lines').click();
  await r.block.locator(`.g-mark[data-line="${lineOf(3, 1)}"]`).click();
  await page.keyboard.type('Keep me.');
  await page.keyboard.press('Control+Enter');
  await openRevision(page, r, 1);
  await expect(menuOf(r)).toContainText('Revision 1');
  // Drawn again there, as its agent’s word does.
  await r.comment();
  await synced(page, room.app);
  await page.reload();
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await expect(r.block.locator('.rv-thread', { hasText: 'Keep me.' }).locator('.status-tag.draft')).toHaveCount(1);
});

test('#2213 an older revision has the title it had', async ({ page }) => {
  const r = await room.open(page, 'Renamed', { content: 'One.' });
  const base = { id: r.blockId, type: 'review', version: 1, fallback: 'x', format: 'markdown' };
  const revise = async (/** @type {string} */ title, /** @type {string} */ content) =>
    expect((await r.tools('author').update_block({ block: { ...base, title, content } })).ok).toBe(true);
  await revise('plan.md', 'One.\nTwo.');
  await revise('the-plan.md', 'One.\nTwo.\nThree.');
  await synced(page, room.app);
  const title = r.block.locator('.block-head .title');
  await expect(title).toHaveText('the-plan.md');
  // Revision 1’s is the one after it’s, which is kept once.
  for (const n of [2, 1]) {
    await openRevision(page, r, n);
    await expect(menuOf(r)).toContainText(`Revision ${n}`);
    await expect(title).toHaveText('plan.md');
  }
});

test('#69 “1 open review” goes to the revision that waits on the person, though an older one was open', async ({ page }) => {
  const r = await room.open(page, 'Open review', { revisions: 3 });
  await openRevision(page, r, 1);
  await expect(menuOf(r)).toContainText('Revision 1');
  await page.locator('[data-open-asks]:visible', { hasText: '1 open review' }).first().click();
  await expect(menuOf(r)).toContainText('Revision 3');
  await expect(r.block.getByRole('button', { name: 'Submit review', exact: true })).toBeVisible();
});
