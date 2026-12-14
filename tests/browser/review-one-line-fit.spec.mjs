// #2217: a review’s one-line threads fit their block at every width, and are the same on an app review and on an older
// revision (designs/review-cases.md, “One line each”, rows 2.16 and 2.17). What a line does is in review-one-line.spec.mjs.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-one-line-fit');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const TEXT = 'One.\nTwo, with a word to quote.\nThree.';
const threadOf = (/** @type {any} */ r, /** @type {string} */ id) => r.block.locator(`[data-thread="${id}"]`);
const lineOf = (/** @type {any} */ r, /** @type {string} */ id) => threadOf(r, id).locator('.rv-one');
/** A review with critic’s threads on it, in Lines: `more` replies in the first, from its author and the critic in turn. */
async function withThreads(
  /** @type {any} */ page,
  /** @type {string} */ title,
  { more = 0, comments = [{ line: 1, text: 'Why **first**?' }], content = TEXT } = {},
) {
  const r = await room.open(page, title, { content });
  expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
  await replies(r, more);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  return r;
}
/** The critic replies in its first thread, n times. */
async function replies(/** @type {any} */ r, /** @type {number} */ n, from = 1) {
  for (let i = from; i < from + n; i++)
    expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ threadId: 'critic-1', text: `Reply ${i}.` }] })).ok).toBe(true);
}

for (const width of [375, 1440, 2560])
  for (const where of ['in the conversation', 'in the panel', 'full screen'])
    test(`2.16 no line wraps or runs past its block at ${width} px, ${where}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      const long = 'A long first sentence that goes on well past the end of any line here, and then some more of it to be sure. '.repeat(4);
      const quote = { line: 2, col: 1, endLine: 2, endCol: 26, quote: 'Two, with a word to quote.' };
      const r = await room.open(page, `Widths ${width} ${where}`, { content: TEXT, topic: where === 'in the panel' });
      const comments = [
        { line: 1, text: long },
        { ...quote, text: long },
        { line: 3, text: long },
      ];
      expect((await r.tools('critic').review_block({ blockId: r.blockId, comments })).ok).toBe(true);
      await replies(r, 4);
      // The third’s text goes, a reply opens it again, and its author addresses it: both tags, the most a line has.
      const shorter = TEXT.split('\n').slice(0, 2).join('\n');
      await r.reviseTo(shorter, TEXT);
      expect((await r.tools('critic').review_block({ blockId: r.blockId, comments: [{ threadId: 'critic-3', text: 'It mattered.' }] })).ok).toBe(true);
      // Its author reads that first: until it has, its update leaves the comment open (review-cases.md, 3.36).
      const { delivery } = room.app.rt;
      await expect.poll(() => delivery.ungiven(r.itemOf().sessionId).length, { message: 'the author read the reply' }).toBe(0);
      const threads = r.itemOf().block.threads.map((/** @type {any} */ t) => (t.id === 'critic-3' ? { ...t, status: 'resolved' } : t));
      const block = { id: r.blockId, type: 'review', version: 1, title: 'plan.md', fallback: 'x', format: 'markdown', content: shorter, threads };
      expect((await r.tools('author').update_block({ block })).ok).toBe(true);
      await synced(page, room.app);
      if (where === 'full screen') await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
      await expect(lineOf(r, 'critic-3').locator('.status-tag')).toHaveText(['Addressed', 'Its text changed']);
      // Fonts differ by machine: a wider one than this one’s fits too.
      await page.addStyleTag({ content: '.rv-one * { letter-spacing: 0.5px }' });
      const fit = await r.block.locator('.rv-one').evaluateAll((els) =>
        els.map((el) => {
          const box = el.getBoundingClientRect();
          const parts = [...el.children].filter((c) => c.getClientRects().length).map((c) => c.getBoundingClientRect());
          const words = /** @type {Element} */ (el.querySelector('.rv-words'));
          return {
            tall: box.height,
            over: Math.max(...parts.map((p) => p.right)) - box.right,
            overlaps: parts.some((p, k) => k > 0 && p.left < parts[k - 1].right - 0.5),
            cut: getComputedStyle(words).textOverflow,
            words: words.getBoundingClientRect().width,
          };
        }),
      );
      expect(fit).toHaveLength(3);
      for (const f of fit) {
        expect(f.tall, 'one line').toBeLessThanOrEqual(41);
        expect(f.over, 'within its line').toBeLessThanOrEqual(0);
        expect(f.overlaps, 'no part over another').toBe(false);
        expect(f.cut).toBe('ellipsis');
        expect(f.words, 'with some of its words').toBeGreaterThan(30);
      }
    });

test('2.1 under 700 px, a closed line leaves out “Its text changed”, which shows once it’s opened; wider, it’s on the line', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 900 });
  const r = await withThreads(page, 'Changed, narrow');
  const shorter = TEXT.split('\n').slice(1).join('\n');
  await r.reviseTo(shorter, TEXT);
  await replies(r, 1);
  await synced(page, room.app);
  const changed = lineOf(r, 'critic-1').getByText('Its text changed');
  await expect(lineOf(r, 'critic-1').getByText('Open', { exact: true })).toBeVisible();
  await expect(changed).toBeHidden();
  await lineOf(r, 'critic-1').click();
  await expect(changed).toBeVisible();
  // Opened, no room is held for its first words, which are under it.
  expect(await lineOf(r, 'critic-1').evaluate((el) => getComputedStyle(/** @type {Element} */ (el.querySelector('.rv-words'))).minWidth)).toBe('0px');
  await lineOf(r, 'critic-1').click();
  await expect(changed).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(changed).toBeVisible();
});

test('2.17 an app review’s threads, and a finished one on its older revision, are lines too', async ({ page }) => {
  const r = await withThreads(page, 'Older and app');
  const author = r.tools('author');
  expect((await r.tools('critic').review_block({ blockId: r.blockId, resolve: ['critic-1'] })).ok).toBe(true);
  await r.reviseTo(`${TEXT}\nFour.`, TEXT);
  await synced(page, room.app);
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menuitem', { name: /^Revision 1/ }).click();
  await expect(lineOf(r, 'critic-1')).toHaveAttribute('aria-expanded', 'false');
  await expect(lineOf(r, 'critic-1')).toContainText('Resolved');
  await lineOf(r, 'critic-1').click();
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Reopen/ })
    .click();
  await expect(r.block.locator('.rv-revision')).toContainText('Revision 2');
  await expect(lineOf(r, 'critic-1'), 'back in the draft, open').toHaveAttribute('aria-expanded', 'true');
  expect(author.show_app({ id: 'board-one', title: 'Board', code: '<h1>One</h1>' }).ok).toBe(true);
  const look = { id: 'look-one', type: 'review', version: 1, title: 'Look', fallback: 'x', format: 'app', appId: 'board-one' };
  expect(author.show_block({ block: look }).ok).toBe(true);
  expect((await r.tools('critic').review_block({ blockId: 'look-one', comments: [{ anchor: 'head', text: 'Larger.' }] })).ok).toBe(true);
  await synced(page, room.app);
  const app = page.locator('.rv-one', { hasText: 'Larger.' });
  await expect(app).toHaveAttribute('aria-expanded', 'false');
  await app.click();
  await expect(page.locator('.rv-thread .c', { hasText: 'Larger.' })).toBeVisible();
});
