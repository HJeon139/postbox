// What a long review costs the page (#2217; designs/review-cases.md, sheet 9; the scaling bound): drawing it, opening an
// older revision, opening a long thread, and one live update to it each cost the same with 900 finished comments as with
// 300, a third of them the person’s. Before pages, opening an older revision or a long thread read the review whole.

import { expect, test } from '@playwright/test';
import { failOnPageErrors, synced } from './postbox.mjs';
import { again, lineOf, lines, many, say, threadOf } from './review-moved.mjs';
import { roundsRoom } from './review-rounds.mjs';

test.use({ trace: 'off' });

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-pages-cost');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const PAGE_ROUTE = /\/api\/threads\/[^/]+\/items\/[^/]+\/review(\?|$)/;

/**
 * A review at revision 2 whose first revision has `finished` resolved comments, a third of them the person’s, an open
 * thread of 50 comments, and 60 open comments more, so its draft is more than its item’s first page. At most 150 are
 * open at once while it’s made, as a review before pages took.
 * @param {import('@playwright/test').Page} page @param {string} title @param {number} finished
 */
async function longReview(page, title, finished) {
  const r = await room.open(page, title, { content: lines(40) });
  const { rt } = room.app;
  await many(r, 1);
  await say(r, { comments: Array.from({ length: 49 }, (_v, i) => ({ threadId: 'critic-1', text: `Reply ${i + 1}.` })) });
  const theirs = (finished * 2) / 3;
  for (let k = 0; k < theirs; k += 150) {
    const n = Math.min(150, theirs - k);
    await many(r, n, k + 1);
    const ids = Array.from({ length: n }, (_v, i) => `critic-${k + i + 2}`);
    for (let j = 0; j < n; j += 100) await say(r, { resolve: ids.slice(j, j + 100) });
  }
  const id = r.itemOf().id;
  for (let k = 0; k < finished - theirs; k += 150) {
    const n = Math.min(150, finished - theirs - k);
    const comments = Array.from({ length: n }, (_v, i) => ({ line: 1 + (i % 40), text: `Mine ${k + i}.` }));
    await rt.act(r.thread.id, id, 'submit', { verdict: 'comment', comments }, r.itemOf().revision ?? 1);
    for (let i = 1; i <= n; i++) await rt.act(r.thread.id, id, '@status', { threadId: `you-1-${k + i}`, status: 'resolved' });
  }
  await many(r, 60, theirs + 1);
  await r.reviseTo(`${lines(40)}\nMore.`, lines(40));
  return r;
}

/**
 * What each path costs: the comments drawn and the pages asked for on opening the review, the bytes of the pages asked
 * for on opening its older revision and its long thread, and the bytes of the event a new comment makes.
 * @param {import('@playwright/test').Page} page @param {any} r
 */
async function costs(page, r) {
  /** Each page’s bytes, read as its answer comes. @type {Promise<number>[]} */
  const pages = [];
  page.on('response', (res) => {
    if (PAGE_ROUTE.test(res.url())) pages.push(res.body().then((b) => b.length));
  });
  const bytes = async () => (await Promise.all(pages.splice(0))).reduce((a, b) => a + b, 0);
  await again(r, page, room.app);
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
  const opened = { drawn: await r.block.locator('.rv-one').count(), asked: pages.length };
  // More than the item’s first page: the rest of the draft is asked for, so the counts below aren’t two zeros.
  expect(opened.drawn).toBe(61);
  expect(opened.asked).toBeGreaterThan(0);
  await lineOf(r, 'critic-1').click();
  await threadOf(r, 'critic-1').getByRole('button', { name: 'Show 47 more replies' }).click();
  await expect(threadOf(r, 'critic-1').locator('.c')).toHaveCount(50);
  const thread = await bytes();
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menu').getByText('Revision 1', { exact: false }).first().click();
  await expect(r.block.locator('.rv-one')).toHaveCount(50);
  const older = await bytes();
  /** @type {number[]} */
  const events = [];
  const off = room.app.store.subscribe((/** @type {any} */ e) => {
    if (e.type === 'item.patch' && e.data.id === r.itemOf().id) events.push(JSON.stringify(e).length);
  });
  await say(r, { comments: [{ threadId: 'critic-1', text: 'One more.' }] });
  await synced(page, room.app);
  off?.();
  return { ...opened, thread, older, event: events.reduce((a, b) => a + b, 0) };
}

test('the scaling bound: a review with 900 finished comments costs the page what one with 300 does', async ({ page }) => {
  test.setTimeout(180_000);
  const fewer = await costs(page, await longReview(page, 'Three hundred finished', 300));
  // The page reads nothing of the next one while it’s made.
  await page.goto('about:blank');
  const more = await costs(page, await longReview(page, 'Nine hundred finished', 900));
  // Ids and numbers grow by a digit, so a few percent is the same cost.
  const same = (/** @type {number} */ a, /** @type {number} */ b) => b <= a * 1.05 + 200;
  expect.soft(more.drawn, 'comments drawn on opening it').toBe(fewer.drawn);
  expect.soft(more.asked, 'pages asked for on opening it').toBe(fewer.asked);
  expect.soft(same(fewer.thread, more.thread), `opening its long thread: ${fewer.thread} and ${more.thread} bytes`).toBe(true);
  expect.soft(same(fewer.older, more.older), `opening its older revision: ${fewer.older} and ${more.older} bytes`).toBe(true);
  expect.soft(same(fewer.event, more.event), `a new comment’s event: ${fewer.event} and ${more.event} bytes`).toBe(true);
});
