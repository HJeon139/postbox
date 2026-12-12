// #2213: after 30 revisions on the many-revision fixture, every thread is on its own text, or outdated with its quote,
// the revision it was on and an excerpt; none sits on text it wasn’t written about. A moved paragraph’s comments
// follow it, and the page draws no outdated thread on the draft.

import { expect, test } from '@playwright/test';
import { quoteOf } from '../../shared/review-comments.mjs';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { draftAt, MOVED, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-outdated');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** The line a line comment was written on, and its revision, from what the fixture’s reviewer said. @param {any} t */
function writtenOn(t) {
  const m = /on line (\d+) in revision (\d+)/.exec(t.comments[0].text);
  if (!m) throw new Error(`No line in “${t.comments[0].text}”`);
  return draftAt(Number(m[2])).split('\n')[Number(m[1]) - 1];
}

test('#2213 at revision 30, each thread is on its own text or outdated, and the page draws only those on the draft', async ({ page }) => {
  test.setTimeout(60_000);
  const r = await room.open(page, 'Outdated threads', { revisions: 30 });
  const lines = draftAt(30).split('\n');
  const threads = r.itemOf().block.threads;
  const outdated = threads.filter((/** @type {any} */ t) => t.outdated);
  expect(outdated.length, 'revisions took some threads’ text').toBeGreaterThan(0);
  for (const t of threads) {
    const what = `${t.id}: ${t.comments[0].text.slice(0, 60)}`;
    if (t.outdated) {
      expect.soft(t.outdated.revision, `${what} names the revision it was on`).toBeLessThan(30);
      expect.soft(t.outdated.excerpt, `${what} keeps the text it was on`).toContain(t.quote ?? writtenOn(t));
    } else if (typeof t.quote === 'string') expect.soft(quoteOf(lines, t), `${what} is on its quote`).toBe(t.quote);
    else expect.soft(lines[t.line - 1], `${what} is on its line’s text`).toBe(writtenOn(t));
  }
  // @perf quoted paragraph 20 at revision 1; revision 5 moved it 24 paragraphs down, and its quote went with it.
  const moved = threads.find((/** @type {any} */ t) => t.quote === `budget${MOVED}` && t.comments[0].text.includes('revision 1.'));
  expect(moved?.outdated, 'the moved paragraph’s comment followed it').toBeUndefined();
  expect(lines[moved.line - 1]).toContain(`Paragraph ${MOVED} `);

  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await expect(r.block.locator('.rv-doc .rv-thread'), 'only the threads on the draft are drawn on it').toHaveCount(threads.length - outdated.length);
  await expect(r.block.locator('.review-bar')).toContainText(`${outdated.length} outdated, of ${threads.length}`);
  // The gutter marks only the lines with threads on the draft.
  const onLines = new Set(threads.filter((/** @type {any} */ t) => !t.outdated).map((/** @type {any} */ t) => t.line));
  expect(await r.block.locator('.rv-doc .marked').count(), 'no line marked for an outdated thread').toBeLessThanOrEqual(onLines.size);
  // Preview draws only the threads on the draft too, and none of an outdated one’s words.
  await viewRadio(r.block, 'Preview').click();
  await expect(r.block.locator('.rv-preview .rv-thread'), 'Preview draws only those on the draft').toHaveCount(threads.length - outdated.length);
  const said = outdated.find((/** @type {any} */ t) => t.comments.length === 2).comments[0].text;
  await expect(r.block.locator('.rv-preview').getByText(said, { exact: true }), 'an outdated thread’s words are on no line').toHaveCount(0);
  // Nor is its quote marked in the text: only the quotes of threads on the draft are.
  const quoted = threads.filter((/** @type {any} */ t) => !t.outdated && typeof t.quote === 'string').length;
  const marks = () => page.evaluate(() => /** @type {any} */ (CSS).highlights.get('rv-quote')?.size ?? 0);
  await expect.poll(marks, { message: 'the quotes on the draft are marked' }).toBeGreaterThan(0);
  expect(await marks(), 'and no outdated one').toBeLessThanOrEqual(quoted);
});

test('#2213 under the review bar, each outdated thread opens to the text it was on and its comments', async ({ page }) => {
  test.setTimeout(60_000);
  const r = await room.open(page, 'Outdated list', { revisions: 10 });
  const gone = r.itemOf().block.threads.filter((/** @type {any} */ t) => t.outdated);
  expect(gone.length, 'revisions took some threads’ text').toBeGreaterThan(0);
  await synced(page, room.app);
  const list = r.block.getByRole('group', { name: 'Outdated comments' });
  await expect(list.locator('details'), 'one for each outdated thread').toHaveCount(gone.length);
  const first = list.locator('details').first();
  await expect(first.getByText(gone[0].comments[0].text, { exact: true }), 'closed, its comments don’t show').toBeHidden();
  // From the keyboard, its focus ring is whole, clear of the heading over it.
  await first.locator('summary').focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(first.locator('summary')).toBeFocused();
  const ring = await first.locator('summary').evaluate((el) => {
    const { outlineOffset, outlineWidth } = getComputedStyle(el);
    const out = Number.parseFloat(outlineOffset) + Number.parseFloat(outlineWidth);
    const list = /** @type {HTMLElement} */ (el.closest('.rv-outdated'));
    const heading = /** @type {Element} */ (list.firstElementChild);
    return { top: el.getBoundingClientRect().top - out, over: heading.getBoundingClientRect().bottom };
  });
  expect(ring.top).toBeGreaterThanOrEqual(ring.over);
  await page.keyboard.press('Enter');
  await expect(first.getByText(gone[0].comments[0].text, { exact: true }), 'open, they do').toBeVisible();
  await expect(first.locator('.status-tag').first(), 'tagged Outdated, not Open').toHaveText('Outdated');
  const gap = await first.evaluate(
    (el) => (el.nextElementSibling?.getBoundingClientRect().top ?? 0) - (el.querySelector('.rv-thread')?.getBoundingClientRect().bottom ?? 0),
  );
  expect(gap, 'the next one stands clear of it').toBeGreaterThanOrEqual(6);
  await expect(first.locator('.rv-excerpt'), 'with the text it was on').toContainText(gone[0].outdated.excerpt.split('\n')[0]);
  // It stays open as more lands.
  r.comment();
  await synced(page, room.app);
  await expect(first.getByText(gone[0].comments[0].text, { exact: true })).toBeVisible();
  // The revision’s notice comes right under the buttons, however many threads are outdated.
  r.revise();
  await expect(r.block.locator('.stale-note')).toContainText('Revision 11 arrived');
  const top = (/** @type {import('@playwright/test').Locator} */ l) => l.evaluate((el) => el.getBoundingClientRect().top);
  expect(await top(r.block.locator('.stale-note'))).toBeLessThan(await top(list));
});

test('#2213 the person’s outdated comment offers Edit on its line of the revision it was on', async ({ page }) => {
  const text = `One.\nTwo, to be cut.${'x'.repeat(900)}\nThree.`;
  const r = await room.open(page, 'Outdated edit', { content: text });
  room.app.rt.act(r.where, r.itemOf().id, 'submit', { verdict: 'comment', comments: [{ line: 2, text: 'Too vague.' }] }, 1);
  await expect.poll(() => r.itemOf().answer?.read, { message: 'the author read the comment' }).toBe(true);
  r.reviseTo('One.\nThree.', text);
  await synced(page, room.app);
  const list = r.block.getByRole('group', { name: 'Outdated comments' });
  await list.locator('summary').first().click();
  await expect(list.getByRole('button', { name: 'Edit your sent comment on line 2 of revision 1' })).toBeVisible();
  // A long line with no space in it wraps inside the excerpt.
  expect(await list.locator('.rv-excerpt').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('#2213 a correction being typed as a revision takes its comment’s text stays open, with its words, caret and focus', async ({ page }) => {
  const text = 'One.\nTwo, to be cut.\nThree.';
  const r = await room.open(page, 'Outdated while corrected', { content: text });
  room.app.rt.act(r.where, r.itemOf().id, 'submit', { verdict: 'comment', comments: [{ line: 2, text: 'Too vague.' }] }, 1);
  await expect.poll(() => r.itemOf().answer?.read, { message: 'the author read the comment' }).toBe(true);
  await synced(page, room.app);
  await r.block.getByRole('radio', { name: 'Lines' }).click();
  await r.block.getByRole('button', { name: /^Edit your sent comment on line 2/ }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' Say which');
  // The caret is inside what was typed, where the next words go.
  for (let i = 0; i < 'which'.length; i++) await page.keyboard.press('ArrowLeft');
  r.reviseTo('One.\nThree.', text);
  await synced(page, room.app);
  const box = r.block.getByRole('group', { name: 'Outdated comments' }).getByRole('textbox', { name: 'Edit your sent comment on line 2 of revision 1' });
  await expect(box).toBeFocused();
  await page.keyboard.type('exactly ');
  await expect(box).toHaveValue('Too vague. Say exactly which');
  await page.keyboard.press('Control+Enter');
  await expect.poll(() => r.itemOf().block.threads[0].comments.at(-1).text).toBe('Too vague. Say exactly which');
});
