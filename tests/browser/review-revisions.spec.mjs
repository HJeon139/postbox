// #2213: the menu in a review’s header opens any revision, read-only, with the finished comments made on it on the words
// they were about, as an agent app’s version menu opens an older version. The block ends at its controls: no list, and no
// notice, goes below them (the owner, 12 December 2026).

import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { reviewIn } from '../review-item.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { draftAt, INSERTED, lineOf, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-revisions');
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

test('#2213 an older revision opens on its own text, with the finished comments made on it where they were, and nothing to answer', async ({ page }) => {
  const r = await room.open(page, 'Older revisions', { revisions: 5, settled: true });
  const threads = r.itemOf().block.threads;
  await openRevision(page, r, 2);
  await expect(menuOf(r), 'with focus still on the menu').toBeFocused();
  await expect(menuOf(r)).toContainText('Revision 2');
  const filed = r.itemOf().past.find((/** @type {any} */ p) => p.revision === 2).threads;
  await expect(r.block.locator('.app-note')).toContainText(`Viewing revision 2, read-only, with ${filed.length} finished comments on it.`);
  await viewRadio(r.block, 'Lines').click();
  // Its text, not today’s: paragraph 10 went at revision 3.
  await expect(r.block.locator('.rv-doc').getByText('Paragraph 10 explains', { exact: false })).toBeVisible();
  await expect(r.block.locator('.rv-doc .rv-thread')).toHaveCount(filed.length);
  for (const at of filed) {
    const said = threads.find((/** @type {any} */ t) => t.id === at.id).comments[0].text.split('\n')[0];
    const line = await r.block
      .locator('.rv-thread', { hasText: said })
      .first()
      .evaluate((el) => {
        let row = el.previousElementSibling;
        while (row && !row.querySelector('.g-ln')) row = row.previousElementSibling;
        return Number((row?.querySelector('.g-ln')?.textContent ?? '').replace(/\D/g, ''));
      });
    expect.soft(line, said).toBe(at.line);
  }
  await expect(r.block.locator('.block-foot'), 'no verdict and no Submit').toHaveCount(0);
  await expect(r.block.getByRole('button', { name: 'Dismiss', exact: true }), 'in the header, and dimmed').toBeDisabled();
  await expect(r.block.getByRole('button', { name: /^Comment on line/ })).toHaveCount(0);
  await expect(viewRadio(r.block, 'Changes')).toBeDisabled();
  await r.block.getByRole('button', { name: 'Back to revision 5', exact: true }).click();
  await expect(menuOf(r)).toBeFocused();
  await expect(menuOf(r)).toContainText('Revision 5 · updated');
  await expect(r.block.getByRole('button', { name: 'Submit review', exact: true })).toBeVisible();
});

test('#2213 the menu lists every revision, newest first, with what finished on it and what was said of it', async ({ page }) => {
  const r = await room.open(page, 'The menu', { revisions: 5, settled: true });
  await menuOf(r).click();
  const menu = page.getByRole('menu', { name: 'Revisions' });
  const rows = menu.getByRole('menuitem');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(0)).toContainText(/Revision 5.*current/s);
  await expect(rows.nth(0)).toHaveAttribute('aria-current', 'true');
  await expect(rows.nth(1)).toContainText(/Revision 4 · \d+ resolved.*critic asked for changes to it/s);
  await expect(rows.filter({ hasText: 'outdated' }), 'paragraph 10 went, with a comment on it').not.toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menuOf(r)).toBeFocused();
});

test('#2213 the menu’s counts are the tags on that revision: one resolved before its text went is resolved', async ({ page }) => {
  const text = 'One.\nTwo.\nThree.';
  const r = await room.open(page, 'Counts and tags', { content: text });
  const comments = [1, 2].map((line) => ({ line, text: `On ${line}.` }));
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
  const base = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown' };
  expect((await r.tools('critic').review_block({ blockId: r.blockId, resolve: ['critic-1'] })).ok).toBe(true);
  expect((await r.tools('author').update_block({ block: { ...base, content: 'Three.', threads: r.itemOf().block.threads } })).ok).toBe(true);
  await synced(page, room.app);
  await menuOf(r).click();
  await expect(page.getByRole('menuitem', { name: /^Revision 1/ })).toContainText('1 resolved, 1 outdated');
  await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
  await expect(r.block.locator('.rv-thread .status-tag')).toHaveText(['Resolved', 'Outdated']);
});

test('#2213 what the person is writing waits in the draft while they read an older revision, and a revision that lands leaves them there', async ({ page }) => {
  const r = await room.open(page, 'Reading back', { revisions: 4 });
  await viewRadio(r.block, 'Lines').click();
  await r.block.locator(`.g-mark[data-line="${lineOf(4, 1)}"]`).click();
  await page.keyboard.type('Half a thought');
  await openRevision(page, r, 1);
  await expect(r.block.locator('textarea')).toHaveCount(0);
  await r.round();
  await synced(page, room.app);
  await expect(menuOf(r), 'still on revision 1').toContainText('Revision 1');
  await r.block.getByRole('button', { name: 'Back to revision 5', exact: true }).click();
  await expect(r.block.locator('textarea')).toHaveValue('Half a thought');
});

test('#2213 a draft comment on a line an older revision doesn’t have isn’t shown there, and is where it was on the way back', async ({ page }) => {
  // Paragraph 100 came at revision 7.
  const r = await room.open(page, 'A draft stays', { revisions: 7 });
  await viewRadio(r.block, 'Lines').click();
  const line = lineOf(7, INSERTED[0]);
  await r.block.locator(`.g-mark[data-line="${line}"]`).click();
  await page.keyboard.type('Why a hundred?');
  await page.keyboard.press('Control+Enter');
  const draft = r.block.locator('.rv-thread', { hasText: 'Why a hundred?' });
  await expect(draft).toBeVisible();
  await openRevision(page, r, 2);
  await expect(menuOf(r)).toContainText('Revision 2');
  await expect(draft).toHaveCount(0);
  await r.block.getByRole('button', { name: 'Back to revision 7', exact: true }).click();
  await expect(draft).toBeVisible();
  await expect(draft, 'not tagged as moved').not.toContainText('changed');
  expect(await draft.evaluate((d) => d.previousElementSibling?.textContent)).toContain(`Paragraph ${INSERTED[0]} `);
});

test('#2213 a revision whose text wasn’t kept shows its comments with where they were, and says so', async ({ page }) => {
  const r = await room.open(page, 'Not kept', { revisions: 3, settled: true });
  const item = r.itemOf();
  // As a review from before texts were kept.
  const past = item.past.map(({ sha256: _s, ...p }) => p);
  room.app.rt.threads.patchItem(r.where, item.id, { past });
  await synced(page, room.app);
  await openRevision(page, r, 1);
  await expect(r.block.locator('.app-note')).toContainText('Its text wasn’t kept.');
  await expect(r.block.locator('.rv-thread')).toHaveCount(past[0].threads.length);
  await expect(r.block.locator('.rv-thread').first()).toContainText(`line ${past[0].threads[0].line}`);
});

test('#2213 a text whose file is damaged says so, with its comments still there', async ({ page }) => {
  const r = await room.open(page, 'Damaged', { revisions: 3, settled: true });
  const item = r.itemOf();
  await writeFile(join(room.app.store.dir, 'reviews', r.where, `${item.id}.texts`, '1'), 'Something else.');
  allowPageError(page, /Failed to load resource/);
  await openRevision(page, r, 1);
  await expect(r.block.locator('.app-note')).toContainText('Its text can’t be shown: the file is missing or damaged.');
  await expect(r.block.locator('.rv-thread')).toHaveCount(item.past[0].threads.length);
});

test('#2213 an older revision is drawn as what it was, though the review is something else now', async ({ page }) => {
  const r = await room.open(page, 'Was code', { content: '# One' });
  const base = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'x' };
  expect((await r.tools('author').update_block({ block: { ...base, format: 'code', language: 'js', content: 'const two = 2;' } })).ok).toBe(true);
  await synced(page, room.app);
  await expect(viewRadio(r.block, 'Preview'), 'code has no Preview').toHaveCount(0);
  await openRevision(page, r, 1);
  await viewRadio(r.block, 'Preview').click();
  await expect(r.block.locator('.rv-preview').getByRole('heading', { name: 'One' })).toBeVisible();
});

test('#2213 a revision that doesn’t load leaves the person where they are, and says what to do', async ({ page }) => {
  const r = await room.open(page, 'Not loaded', { revisions: 3 });
  allowPageError(page, /Failed to load resource/);
  await page.route('**/revisions/1', (route) => route.fulfill({ status: 500, body: 'no' }));
  await openRevision(page, r, 1);
  await expect(page.locator('.toast')).toContainText('Revision 1 didn’t load');
  await expect(menuOf(r)).toContainText('Revision 3');
});

test('#2213 the block ends at its controls, whatever happens to it, and Submit review is the last of them', async ({ page }) => {
  const r = await room.open(page, 'Ends at its controls', { revisions: 3 });
  const last = () =>
    r.block.evaluate((b) => {
      const foot = /** @type {HTMLElement} */ ([...b.querySelectorAll('.block-foot')].at(-1));
      // Only what’s drawn: the rest has no place of its own.
      const under = [...b.querySelectorAll('*')].filter(
        (x) => x.getClientRects().length && x.getBoundingClientRect().top >= foot.getBoundingClientRect().bottom - 1,
      );
      return { under: under.length, last: [...foot.querySelectorAll('button')].at(-1)?.textContent };
    });
  expect(await last()).toEqual({ under: 0, last: 'Submit review' });
  await r.round();
  await synced(page, room.app);
  await expect(menuOf(r)).toContainText('Revision 4');
  expect(await last(), 'after a revision').toEqual({ under: 0, last: 'Submit review' });
});

test('#2213 Changes compares with the revision before it, though the agent sent none to compare with', async ({ page }) => {
  const text = 'One.\nTwo.';
  const r = await room.open(page, 'No previous', { content: text });
  const block = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown', content: 'One.\nTwo.\nThree.' };
  expect((await r.tools('author').update_block({ block })).ok).toBe(true);
  await synced(page, room.app);
  await page.reload();
  await synced(page, room.app);
  await viewRadio(r.block, 'Changes').click();
  await expect(r.block.locator('.rv-line.add')).toContainText('Three.');
  await expect(r.block.locator('.app-note')).toHaveText('Changes since revision 1');
  expect(draftAt(1)).not.toBe(text);
});

test('#2213 an app review’s finished comment leaves its part’s heading and its region with it, and is read on its revision', async ({ page }) => {
  const r = await room.open(page, 'An app review', { content: 'x' });
  const author = r.tools('author');
  const app = (/** @type {string} */ code) => ({ id: 'board', title: 'Board', code });
  expect(author.show_app(app('<h1>One</h1>')).ok).toBe(true);
  const look = { id: 'look', type: 'review', version: 1, title: 'Look', fallback: 'x', format: 'app', appId: 'board' };
  expect(author.show_block({ block: look }).ok).toBe(true);
  expect((await r.tools('critic').review_block({ blockId: 'look', comments: [{ anchor: 'head', text: 'Larger.' }] })).ok).toBe(true);
  const item = () => reviewIn(room.app.rt, r.where, 'look', room.app.store.pending.items(r.where));
  await synced(page, room.app);
  const block = page.locator(`[data-block-item="${item().id}"]`);
  await expect(block.getByText('On head', { exact: true })).toBeVisible();
  author.update_app(app('<h1>Two</h1>'));
  const threads = item().block.threads.map((/** @type {any} */ t) => ({ ...t, status: 'resolved' }));
  expect((await author.update_block({ block: { ...look, threads } })).ok).toBe(true);
  expect((await r.tools('critic').review_block({ blockId: 'look', revision: 2, resolve: [threads[0].id] })).ok).toBe(true);
  await synced(page, room.app);
  await expect(block.getByText('On head', { exact: true })).toHaveCount(0);
  await openRevision(page, { block }, 1);
  await expect(block.locator('.rv-thread')).toContainText('Larger.');
  await expect(block.locator('.rv-thread .rv-one'), 'with the part it was on').toContainText('head');
  await expect(block.locator('.app-note')).toContainText('Viewing revision 1, read-only, with 1 finished comment on it.');
});
