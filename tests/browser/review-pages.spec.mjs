// A long review read a page at a time (#2217, designs/review-cases.md, sheet 9): an older revision’s finished comments
// come 50 at a time as the person asks, and a page that’s slow or fails says so on its button, with what’s drawn kept. A
// thread takes any number of comments, and a long send goes in parts.

import { expect, test } from '@playwright/test';
import { reviewItem } from '../review-item.mjs';
import { allowPageError, failOnPageErrors, synced } from './postbox.mjs';
import { again, lineOf, lines, many, reviewPages, say, threadOf } from './review-moved.mjs';
import { roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-pages');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const UNREAD = 'Postbox couldn’t read this review’s comments (EACCES). Check its data folder, then try again.';
const ones = (/** @type {any} */ r) => r.block.locator('.rv-one');
/** How many threads the review has on the server, none while it has none. @param {any} r */
const threadsIn = (r) => reviewItem(room.app.rt, r.thread.id, r.itemOf()).block.threads?.length ?? 0;
const ids = (/** @type {number} */ n) => Array.from({ length: n }, (_v, i) => `critic-${i + 1}`);

/** A review whose first revision has n finished comments, opened on that revision. @param {import('@playwright/test').Page} page @param {string} title @param {number} n */
async function finishedOnFirst(page, title, n) {
  const r = await room.open(page, title, { content: lines(40) });
  await many(r, n);
  for (let k = 0; k < n; k += 100) await say(r, { resolve: ids(n).slice(k, k + 100) });
  await r.reviseTo(`${lines(40)}\nMore.`, lines(40));
  const rest = await reviewPages(page);
  await again(r, page, room.app);
  await r.block.locator('.rv-revision').click();
  await page.getByRole('menu').getByText('Revision 1', { exact: false }).first().click();
  return { r, rest };
}

test('9.11, 9.2 an older revision with 120 finished comments draws 50, then 50 more and the rest as the person asks', async ({ page }) => {
  const { r, rest } = await finishedOnFirst(page, 'Long ago', 120);
  await expect(ones(r)).toHaveCount(50);
  const more = r.block.getByRole('button', { name: 'Show 50 more comments (70 left)' });
  await expect(more).toBeVisible();
  expect(rest.asked(), 'its first page').toBe(1);
  await more.click();
  await expect(ones(r)).toHaveCount(100);
  await r.block.getByRole('button', { name: 'Show 20 more comments' }).click();
  await expect(ones(r)).toHaveCount(120);
  await expect(r.block.locator('[data-part^="rest:"]')).toHaveCount(0);
  expect(rest.asked()).toBe(3);
  await expect(ones(r).filter({ hasText: 'Point 0.' })).toHaveCount(1);
  await expect(ones(r).filter({ hasText: 'Point 119.' })).toHaveCount(1);
});

test('9.3 the next page slow, then failing: its button says it’s loading, then the failure, with Try again, and what’s drawn stays', async ({ page }) => {
  const { r, rest } = await finishedOnFirst(page, 'Slow link', 70);
  await expect(ones(r)).toHaveCount(50);
  const letGo = rest.hold(UNREAD);
  allowPageError(page, /status of 503/, { times: 1 });
  await r.block.getByRole('button', { name: 'Show 20 more comments' }).click();
  const loading = r.block.getByRole('button', { name: 'Loading comments' });
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute('aria-disabled', 'true');
  await expect(ones(r)).toHaveCount(50);
  letGo();
  await expect(r.block.getByRole('alert').filter({ hasText: 'didn’t load' })).toContainText(`The rest of the comments didn’t load. ${UNREAD}`);
  await expect(ones(r), 'what’s drawn stays').toHaveCount(50);
  await r.block.getByRole('button', { name: 'Try again' }).click();
  await expect(ones(r)).toHaveCount(70);
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
});

test('9.2, 9.5 a thread of 121 comments takes them all, and shows the next 50 of its folded replies at each press', async ({ page }) => {
  const r = await room.open(page, 'A long talk', { content: lines(5) });
  await many(r, 1);
  for (let k = 0; k < 120; k += 40) await say(r, { comments: Array.from({ length: 40 }, (_v, i) => ({ threadId: 'critic-1', text: `Reply ${k + i + 1}.` })) });
  const rest = await reviewPages(page);
  await again(r, page, room.app);
  await lineOf(r, 'critic-1').click();
  const thread = threadOf(r, 'critic-1');
  await expect(thread.locator('.c')).toHaveCount(3);
  await thread.getByRole('button', { name: 'Show 50 more replies (118 left)' }).click();
  await expect(thread.locator('.c')).toHaveCount(53);
  await expect(thread.locator('.c').nth(1)).toContainText('Reply 69.');
  await thread.getByRole('button', { name: 'Show 50 more replies (68 left)' }).click();
  await expect(thread.locator('.c')).toHaveCount(103);
  await thread.getByRole('button', { name: 'Show 18 more replies' }).click();
  await expect(thread.locator('.c')).toHaveCount(121);
  await expect(thread.locator('.c').nth(1)).toContainText('Reply 1.');
  expect(rest.asked(), 'a page of 50 a press').toBe(3);
});

test('9.6, 9.8 a draft of 450 comments is all there after a reload, and goes in three parts that leave it as each lands', async ({ page }) => {
  const r = await room.open(page, 'A long send', { content: lines(40) });
  const id = r.itemOf().id;
  const comments = Array.from({ length: 450 }, (_v, i) => ({ line: 1 + (i % 40), text: `Note ${i}.` }));
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [`pb-review-draft-${id}`, JSON.stringify({ revision: r.itemOf().revision ?? 1, verdict: 'comment', comments, sent: [], on: null })],
  );
  const parts = [];
  await page.route(/\/api\/threads\/[^/]+\/items\/[^/]+\/act$/, async (route) => {
    parts.push(route.request().postDataJSON()?.values?.part ?? null);
    await route.continue();
  });
  await again(r, page, room.app);
  await expect(r.block.locator('.rv-said')).toContainText('450 draft comments');
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(r.block.locator('.rv-said')).not.toContainText('draft comment');
  expect(parts.map((p) => p && [p.n, p.of])).toEqual([
    [1, 3],
    [2, 3],
    [3, 3],
  ]);
  await expect.poll(() => threadsIn(r)).toBe(450);
});

test('9.7 a part that fails stops the send: what landed stays sent, the rest stays the draft, and sending again adds none twice', async ({ page }) => {
  const r = await room.open(page, 'A broken send', { content: lines(40) });
  const id = r.itemOf().id;
  const comments = Array.from({ length: 250 }, (_v, i) => ({ line: 1 + (i % 40), text: `Note ${i}.` }));
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [`pb-review-draft-${id}`, JSON.stringify({ revision: r.itemOf().revision ?? 1, verdict: 'approve', comments, sent: [], on: null })],
  );
  let n = 0;
  await page.route(/\/api\/threads\/[^/]+\/items\/[^/]+\/act$/, async (route) => {
    if (++n === 2) return route.abort('connectionreset');
    await route.continue();
  });
  allowPageError(page, /Failed to load resource|ERR_CONNECTION_RESET/, { times: 2 });
  await again(r, page, room.app);
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(r.block.locator('.rv-said')).toContainText('50 draft comments');
  await expect.poll(() => threadsIn(r)).toBe(200);
  // What the first part made is drawn before the person sends again.
  await synced(page, room.app);
  await expect(r.block.getByRole('button', { name: 'Submit review', exact: true })).toHaveAttribute('aria-disabled', 'false');
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(r.block.locator('.rv-said')).not.toContainText('draft comment');
  await expect.poll(() => threadsIn(r)).toBe(250);
});

test('9.4 a draft of 120 open comments loading while others land, finish and come back draws each once, all of them', async ({ page }) => {
  const r = await room.open(page, 'Busy while loading', { content: lines(40) });
  await many(r, 120);
  const rest = await reviewPages(page);
  const letGo = rest.hold();
  await again(r, page, room.app);
  await expect(ones(r)).toHaveCount(20);
  await say(r, { comments: [{ line: 2, text: 'While it loads.' }], resolve: ['critic-3', 'critic-90'] });
  await say(r, { reopen: ['critic-90'] });
  letGo();
  await synced(page, room.app);
  // The draft shows the open comments, and those finished that were started on this revision: all 121, once each.
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
  await expect(ones(r)).toHaveCount(threadsIn(r));
  await expect(ones(r)).toHaveCount(121);
  await expect(ones(r).filter({ hasText: 'While it loads.' })).toHaveCount(1);
  await expect(r.block.locator('[data-thread="critic-90"]')).toHaveCount(1);
  await expect(r.block.locator('[data-thread="critic-3"]')).toContainText('Resolved');
});

test('9.7 a send that stopped partway goes on by itself when the review is opened again, as the same send, with what was written since', async ({ page }) => {
  const r = await room.open(page, 'Resumed', { content: lines(40) });
  const id = r.itemOf().id;
  const comments = Array.from({ length: 450 }, (_v, i) => ({ line: 1 + (i % 40), text: `Note ${i}.` }));
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [`pb-review-draft-${id}`, JSON.stringify({ revision: r.itemOf().revision ?? 1, verdict: 'request_changes', comments, sent: [], on: null })],
  );
  /** @type {any[]} */
  const parts = [];
  let cut = true;
  /** @type {() => void} */
  let wasCut = () => {};
  const partTwoCut = new Promise((done) => {
    wasCut = () => done(undefined);
  });
  await page.route(/\/api\/threads\/[^/]+\/items\/[^/]+\/act$/, async (route) => {
    const part = route.request().postDataJSON()?.values?.part ?? null;
    // The tab goes away as its second part is on its way, once, whenever the page sends it (#2638).
    if (part?.n === 2 && cut) {
      cut = false;
      wasCut();
      return route.abort('connectionreset');
    }
    parts.push(part && [part.send, part.n, part.of]);
    await route.continue();
  });
  allowPageError(page, /Failed to load resource|ERR_CONNECTION_RESET/, { times: 2 });
  await again(r, page, room.app);
  await r.block.getByRole('button', { name: 'Submit review', exact: true }).click();
  await expect(r.block.locator('.rv-said')).toContainText('250 draft comments');
  await partTwoCut;
  // The send has stopped, so the app writes no more of its draft over the edit below.
  await expect(r.block.getByRole('button', { name: 'Submit review', exact: true })).toHaveAttribute('aria-disabled', 'false');
  // A comment written since, as by another tab: it goes in the send's parts left, which hold it.
  await page.evaluate((key) => {
    const draft = JSON.parse(localStorage.getItem(key) ?? '{}');
    draft.comments.push({ line: 3, text: 'Written since.' });
    localStorage.setItem(key, JSON.stringify(draft));
  }, `pb-review-draft-${id}`);
  await again(r, page, room.app);
  await expect(r.block.locator('.rv-said')).not.toContainText('draft comment');
  await expect.poll(() => threadsIn(r)).toBe(451);
  expect(parts.map((p) => p.slice(1))).toEqual([
    [1, 3],
    [2, 3],
    [3, 3],
  ]);
  expect(new Set(parts.map((p) => p[0])).size, 'one send').toBe(1);
  expect(
    r
      .itemOf()
      .reviews.filter((/** @type {any} */ e) => e.person && e.verdict)
      .map((/** @type {any} */ e) => e.verdict),
  ).toEqual(['request_changes']);
});
