// #2217: a comment thread on a review is one line until it’s opened (designs/review-cases.md, “One line each”, whose row each test
// names). What the person opens, writes in or sends stays open, whatever agents do, until a reload.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-one-line');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const TEXT = 'One.\nTwo, with a word to quote.\nThree.';
const threadOf = (/** @type {any} */ r, /** @type {string} */ id) => r.block.locator(`[data-thread="${id}"]`);
const lineOf = (/** @type {any} */ r, /** @type {string} */ id) => threadOf(r, id).locator('.rv-one');
const said = (/** @type {any} */ r, /** @type {string} */ id) => threadOf(r, id).locator('.c');
/** A review with critic’s threads on it, in Lines: `more` replies in the first, from its author and the critic in turn. */
async function withThreads(
  /** @type {any} */ page,
  /** @type {string} */ title,
  { more = 0, comments = [{ line: 1, text: 'Why **first**?' }], content = TEXT } = {},
) {
  const r = await room.open(page, title, { content });
  expect(r.tools('critic').review_block({ blockId: r.blockId, comments }).ok).toBe(true);
  replies(r, more);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  return r;
}
/** The critic replies in its first thread, n times. */
function replies(/** @type {any} */ r, /** @type {number} */ n, from = 1) {
  for (let i = from; i < from + n; i++)
    expect(r.tools('critic').review_block({ blockId: r.blockId, comments: [{ threadId: 'critic-1', text: `Reply ${i}.` }] }).ok).toBe(true);
}

test('2.1 each thread is one line at its text: who, its status, its quote, its first words and how many replies', async ({ page }) => {
  const quote = { line: 2, col: 13, endLine: 2, endCol: 16, quote: 'word' };
  const comments = [
    { line: 1, text: 'Why **first**?\n\nA second paragraph.' },
    { ...quote, text: 'Which word?' },
  ];
  const r = await withThreads(page, 'One line', { more: 3, comments });
  const one = lineOf(r, 'critic-1');
  for (const part of ['critic', 'Open', 'Why first? A second paragraph.', '3 replies']) await expect(one).toContainText(part);
  await expect(one.locator('.i-right')).toBeVisible();
  await expect(said(r, 'critic-1'), 'its comments aren’t drawn').toHaveCount(0);
  await expect(threadOf(r, 'critic-1').getByRole('button', { name: /^(Reply|Resolve)/ })).toHaveCount(0);
  await expect(lineOf(r, 'critic-2').locator('q')).toHaveText('word');
  await expect(lineOf(r, 'critic-2')).not.toContainText('repl');
  // Right under its line.
  expect(await threadOf(r, 'critic-1').evaluate((t) => t.previousElementSibling?.textContent)).toContain('One.');
  await viewRadio(r.block, 'Preview').click();
  await expect(one).toContainText('Why first?');
  await expect(said(r, 'critic-1')).toHaveCount(0);
  // And in Changes, opened there too.
  r.reviseTo(`${TEXT}\nFour.`, TEXT);
  await synced(page, room.app);
  await viewRadio(r.block, 'Changes').click();
  await expect(r.block.locator('.rv-line.add')).toContainText('Four.');
  await expect(one).toHaveAttribute('aria-expanded', 'false');
  await one.click();
  await expect(said(r, 'critic-1').first()).toContainText('Why first?');
});

test('2.2, 2.12 a press opens it in place with its buttons, and another closes it', async ({ page }) => {
  const r = await withThreads(page, 'Pressed');
  const one = lineOf(r, 'critic-1');
  const at = await one.boundingBox();
  await one.click();
  await expect(one).toHaveAttribute('aria-expanded', 'true');
  await expect(one, 'with focus').toBeFocused();
  expect((await one.boundingBox())?.y, 'the line stays where it was pressed').toBeCloseTo(at?.y ?? 0, 0);
  await expect(said(r, 'critic-1').locator('strong')).toHaveText('first');
  const buttons = threadOf(r, 'critic-1').locator('.rv-thread-actions button');
  await expect(buttons).toHaveText(['Reply', 'Resolve']);
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Resolve/ })
    .click();
  await expect(buttons, 'Reopen once it’s resolved').toHaveText(['Reply', 'Reopen']);
  await expect(one, 'and it stays open').toHaveAttribute('aria-expanded', 'true');
  await expect(one).toContainText('Resolved');
  await one.click();
  await expect(one).toHaveAttribute('aria-expanded', 'false');
  await expect(said(r, 'critic-1')).toHaveCount(0);
});

for (const [n, shows, more] of /** @type {[number, number, string | null][]} */ ([
  [1, 1, null],
  [3, 3, null],
  [4, 3, 'Show 1 more reply'],
  [50, 3, 'Show 47 more replies'],
]))
  test(`2.3 to 2.5 opened with ${n} comment${n === 1 ? '' : 's'}, ${more ?? 'all show'}`, async ({ page }) => {
    const r = await withThreads(page, `Folded ${n}`, { more: n - 1 });
    await lineOf(r, 'critic-1').click();
    await expect(said(r, 'critic-1')).toHaveCount(shows);
    const button = threadOf(r, 'critic-1').getByRole('button', { name: /^Show \d+ more/ });
    if (!more) return void (await expect(button).toHaveCount(0));
    await expect(button).toHaveText(more);
    await expect(said(r, 'critic-1').first()).toContainText('Why first?');
    await expect(said(r, 'critic-1').nth(1)).toContainText(`Reply ${n - 2}.`);
    await expect(said(r, 'critic-1').last()).toContainText(`Reply ${n - 1}.`);
    await button.click();
    await expect(said(r, 'critic-1')).toHaveCount(n);
    await expect(said(r, 'critic-1').nth(1), 'focus goes to the first of them').toBeFocused();
    await expect(said(r, 'critic-1').nth(1)).toContainText('Reply 1.');
    await expect(button).toHaveCount(0);
  });

test('2.6 what’s opened stays open and whole over comments and a revision, and nothing on screen folds, until a reload', async ({ page }) => {
  const r = await withThreads(page, 'Stays open', {
    more: 5,
    comments: [
      { line: 1, text: 'One.' },
      { line: 3, text: 'Three.' },
    ],
  });
  await lineOf(r, 'critic-2').click();
  await lineOf(r, 'critic-1').click();
  await expect(said(r, 'critic-1')).toHaveCount(3);
  replies(r, 4, 6);
  await synced(page, room.app);
  await expect(said(r, 'critic-1'), 'the three on screen, and the four that came').toHaveCount(7);
  await expect(threadOf(r, 'critic-1').getByRole('button', { name: 'Show 3 more replies' }), 'the same three are folded').toBeVisible();
  await threadOf(r, 'critic-1').getByRole('button', { name: 'Show 3 more replies' }).click();
  replies(r, 3, 10);
  r.reviseTo(`${TEXT}\nFour.`, TEXT);
  await synced(page, room.app);
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 2');
  await expect(said(r, 'critic-1'), 'whole').toHaveCount(13);
  await expect(lineOf(r, 'critic-2')).toHaveAttribute('aria-expanded', 'true');
  await page.reload();
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await expect(lineOf(r, 'critic-1'), 'a reload closes it').toHaveAttribute('aria-expanded', 'false');
});

test('2.7 words selected in an opened thread stay selected as a comment arrives', async ({ page }) => {
  const r = await withThreads(page, 'Selected', { more: 1 });
  await lineOf(r, 'critic-1').click();
  await said(r, 'critic-1')
    .first()
    .getByText('Why')
    .evaluate((p) => {
      const range = document.createRange();
      const strong = /** @type {Element} */ (p.querySelector('strong'));
      range.setStart(/** @type {Node} */ (p.firstChild), 1);
      range.setEnd(/** @type {Node} */ (strong.firstChild), 3);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(range);
    });
  const selected = () => page.evaluate(() => getSelection()?.toString());
  expect(await selected()).toBe('hy fir');
  replies(r, 1, 2);
  await synced(page, room.app);
  await expect(said(r, 'critic-1')).toHaveCount(3);
  expect(await selected()).toBe('hy fir');
});

test('2.7 words its agent rewrites under a selection aren’t selected in their new reading', async ({ page }) => {
  const r = await room.open(page, 'Rewritten', { content: 'One.\nTwo.' });
  const base = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown', content: 'One.\nTwo.' };
  const says = (/** @type {string} */ text) => {
    const threads = [{ id: 'own-1', status: 'open', line: 2, comments: [{ author: '@author', text }] }];
    expect(r.tools('author').update_block({ block: { ...base, threads } }).ok).toBe(true);
    return synced(page, room.app);
  };
  await says('It costs ten.');
  await viewRadio(r.block, 'Lines').click();
  await lineOf(r, 'own-1').click();
  await said(r, 'own-1')
    .getByText('It costs')
    .evaluate((p) => getSelection()?.selectAllChildren(p));
  await says('Nobody knows what it costs.');
  await expect(said(r, 'own-1')).toContainText('Nobody knows');
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
});

test('2.8 a thread with the person’s draft or open box in it is open, and the draft isn’t folded or counted', async ({ page }) => {
  const r = await withThreads(page, 'Draft in it', { more: 5 });
  await lineOf(r, 'critic-1').click();
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Reply/ })
    .click();
  await page.keyboard.type('My words.');
  // Forced: it says it can’t be closed now, which Playwright waits out.
  await lineOf(r, 'critic-1').click({ force: true });
  await expect(threadOf(r, 'critic-1').getByRole('textbox'), 'a box isn’t closed over').toHaveValue('My words.');
  await threadOf(r, 'critic-1').getByRole('textbox').press('Escape');
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Reply/ })
    .click();
  await page.keyboard.type('My words.');
  await page.keyboard.press('Control+Enter');
  await page.reload();
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await expect(lineOf(r, 'critic-1'), 'open after a reload too').toHaveAttribute('aria-expanded', 'true');
  await expect(threadOf(r, 'critic-1').locator('.status-tag.draft')).toBeVisible();
  await expect(threadOf(r, 'critic-1').getByRole('button', { name: 'Show 3 more replies' })).toBeVisible();
  await expect(lineOf(r, 'critic-1')).toContainText('5 replies');
});

test('2.9, 2.11 what the person sends is open until a reload, and Edit is on their newest once the rest show', async ({ page }) => {
  const r = await withThreads(page, 'Sent');
  await r.block.getByRole('button', { name: 'Comment on line 3', exact: true }).click();
  await page.keyboard.type('Mine.');
  await page.keyboard.press('Control+Enter');
  await lineOf(r, 'critic-1').click();
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Reply/ })
    .click();
  await page.keyboard.type('My reply.');
  await page.keyboard.press('Control+Enter');
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect.poll(() => r.itemOf().block.threads.length).toBe(2);
  await synced(page, room.app);
  const mine = r.itemOf().block.threads.find((/** @type {any} */ t) => t.id !== 'critic-1').id;
  for (const id of [mine, 'critic-1']) await expect(lineOf(r, id), id).toHaveAttribute('aria-expanded', 'true');
  await expect(said(r, mine)).toContainText('Mine.');
  replies(r, 6, 2);
  await synced(page, room.app);
  await page.reload();
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  for (const id of [mine, 'critic-1']) await expect(lineOf(r, id)).toHaveAttribute('aria-expanded', 'false');
  await lineOf(r, 'critic-1').click();
  const edit = threadOf(r, 'critic-1').getByRole('button', { name: /^Edit your sent comment/ });
  await expect(edit, 'theirs is folded').toHaveCount(0);
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Show \d+ more/ })
    .click();
  await expect(edit).toHaveCount(1);
});

test('an opened thread has one line between any two of its parts: comments, a draft, an open box and its buttons', async ({ page }) => {
  const r = await withThreads(page, 'One border', { more: 4 });
  await lineOf(r, 'critic-1').click();
  /** Where a part’s bottom border and the next one’s top border are both drawn. */
  const doubled = () =>
    threadOf(r, 'critic-1').evaluate((t) => {
      const px = (/** @type {Element} */ el, /** @type {'borderBottomWidth' | 'borderTopWidth'} */ side) => Number.parseFloat(getComputedStyle(el)[side]);
      return [...t.children].flatMap((el) =>
        el.nextElementSibling && px(el, 'borderBottomWidth') + px(el.nextElementSibling, 'borderTopWidth') !== 1 ? [el.className] : [],
      );
    });
  expect(await doubled(), 'above its buttons').toEqual([]);
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Reply/ })
    .click();
  expect(await doubled(), 'above a box').toEqual([]);
  await page.keyboard.type('A draft.');
  await page.keyboard.press('Control+Enter');
  await expect(threadOf(r, 'critic-1').locator('.status-tag.draft')).toBeVisible();
  expect(await doubled(), 'above a draft, and under it').toEqual([]);
});

test('2.14 forty threads on a line are forty lines under it, in the order they came', async ({ page }) => {
  const comments = Array.from({ length: 40 }, (_, i) => ({ line: 1, text: `Point ${i}.` }));
  const r = await withThreads(page, 'Forty', { comments });
  const lines = r.block.locator('.rv-one');
  await expect(lines).toHaveCount(40);
  expect((await lines.allInnerTexts()).map((t) => /Point (\d+)\./.exec(t)?.[1])).toEqual(comments.map((_, i) => String(i)));
  // Together, as one list, in either view.
  for (const view of ['Lines', 'Preview']) {
    await viewRadio(r.block, view).click();
    const boxes = await lines.evaluateAll((els) =>
      els.slice(0, 6).map((el) => /** @type {Element} */ (el.closest('.rv-thread')).getBoundingClientRect().toJSON()),
    );
    for (let i = 1; i < boxes.length; i++) expect(boxes[i].top - boxes[i - 1].bottom, `${view}, ${i}`).toBeCloseTo(2, 0);
  }
});

test('2.15 each line is a button that says who, the status, the place and whether it’s open, and works by keyboard', async ({ page }) => {
  const r = await withThreads(page, 'By keyboard', { more: 2 });
  const one = r.block.getByRole('button', { name: /^critic on line 1 Open Why first\? 2 replies$/, expanded: false });
  await expect(one).toHaveCount(1);
  await one.focus();
  await page.keyboard.press('Enter');
  await expect(lineOf(r, 'critic-1')).toHaveAttribute('aria-expanded', 'true');
  await expect(lineOf(r, 'critic-1')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(lineOf(r, 'critic-1')).toHaveAttribute('aria-expanded', 'false');
  // An update redraws it, with focus still there.
  replies(r, 1, 3);
  await synced(page, room.app);
  await expect(lineOf(r, 'critic-1')).toContainText('3 replies');
  await expect(lineOf(r, 'critic-1')).toBeFocused();
});
