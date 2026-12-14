// A review with more comments than its item has (#2217, designs/review-cases.md, rows 7.13, 7.26 to 7.48, 7.51 and 7.52): it draws
// the newest at once, asks for the rest only when the person looks at something that isn’t there, and says so while it
// waits, or when it can’t. Each change after that is drawn from its event alone.

import { expect, test } from '@playwright/test';
import { fail, reload } from '../../server/store-retry.mjs';
import { allowPageError, allowServerLog, failOnPageErrors, settled, synced } from './postbox.mjs';
import { viewRadio } from './review.mjs';
import { again, lineOf, lines, many, say, threadOf, wholeReviews } from './review-moved.mjs';
import { roundsRoom } from './review-rounds.mjs';
import { pointAt } from './review-wheel.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-moved');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

const UNREAD = 'Postbox couldn’t read this review’s comments (EACCES). Check its data folder, then try again.';
const waiting = (/** @type {any} */ r) => r.block.locator('.rv-waiting');
const ones = (/** @type {any} */ r) => r.block.locator('.rv-one');

test('7.26 finished comments elsewhere and few in the draft ask for nothing, and the revision menu counts them; an older revision asks once', async ({
  page,
}) => {
  const r = await room.open(page, 'Few in the draft', { content: lines(40) });
  await many(r, 6);
  await say(r, { resolve: ['critic-1', 'critic-2'] });
  await r.reviseTo(`${lines(40)}\nMore.`, lines(40));
  const rest = await wholeReviews(page);
  await again(r, page, room.app);
  await expect(ones(r)).toHaveCount(4);
  await r.block.locator('.rv-revision').click();
  await expect(page.getByRole('menu')).toContainText('2 resolved');
  expect(rest.asked(), 'nothing it shows is missing').toBe(0);
  await page.getByRole('menu').getByText('Revision 1', { exact: false }).first().click();
  await expect(ones(r)).toHaveCount(2);
  expect(rest.asked()).toBe(1);
});

test('7.13, 7.27 thirty open: twenty at once, the counts right while the rest load and when they don’t, and Try again', async ({ page }) => {
  const r = await room.open(page, 'Thirty open', { content: lines(40) });
  await many(r, 30);
  const rest = await wholeReviews(page);
  const letGo = rest.hold();
  await again(r, page, room.app);
  await expect(ones(r)).toHaveCount(20);
  await expect(r.block.locator('.rv-rest')).toHaveText('Loading comments');
  await expect(waiting(r)).toHaveText('30 open');
  await waiting(r).click();
  await expect(page.getByRole('menu')).toContainText('10 more not loaded yet');
  await page.keyboard.press('Escape');
  letGo();
  await expect(ones(r)).toHaveCount(30);
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
  expect(rest.asked()).toBe(1);
  // 7.43 More than a page’s worth in one event.
  await many(r, 25, 30);
  await synced(page, room.app);
  await expect(ones(r)).toHaveCount(55);
  expect(rest.asked(), 'from their event alone').toBe(1);
  const works = rest.fail(UNREAD);
  allowPageError(page, /status of 503/, { times: 2 });
  await again(r, page, room.app);
  await expect(r.block.getByRole('alert').filter({ hasText: 'didn’t load' })).toContainText(`The rest of the comments didn’t load. ${UNREAD}`);
  await expect(ones(r)).toHaveCount(20);
  await expect(waiting(r)).toHaveText('55 open');
  works();
  await r.block.getByRole('button', { name: 'Try again' }).click();
  await expect(ones(r)).toHaveCount(55);
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
});

test('7.28, 7.45, 7.48 a long thread opened before its comments are in: counted right, its words as they come, and focus on the first of them', async ({
  page,
}) => {
  const r = await room.open(page, 'A long thread', { content: lines(5) });
  await many(r, 1);
  for (let i = 1; i < 40; i++) await say(r, { comments: [{ threadId: 'critic-1', text: `Reply ${i}.` }] });
  const rest = await wholeReviews(page);
  const letGo = rest.hold();
  await again(r, page, room.app);
  await expect(lineOf(r, 'critic-1')).toContainText('39 replies');
  expect(rest.asked(), 'closed, it lacks nothing').toBe(0);
  await lineOf(r, 'critic-1').click();
  const thread = threadOf(r, 'critic-1');
  await thread.getByRole('button', { name: 'Show 37 more replies' }).click();
  await expect(thread.getByText('Loading comments')).toHaveCount(1);
  await expect(thread.getByText('Loading comments')).toBeFocused();
  await expect(thread.getByRole('button', { name: /^Edit/ })).toHaveCount(0);
  await expect.poll(rest.asked).toBe(1);
  await say(r, { comments: [{ threadId: 'critic-1', text: 'While it loads.' }] });
  await synced(page, room.app);
  letGo();
  await expect(thread.locator('.c')).toHaveCount(41);
  await expect(thread.locator('.c').nth(1)).toContainText('Reply 1.');
  await expect(thread.locator('.c').nth(1)).toBeFocused();
  await expect(thread.locator('.c').last(), 'heard while it waited').toContainText('While it loads.');
  expect(rest.asked()).toBe(1);
});

test('7.13 a long thread whose replies don’t load says so in its place and under the draft, and Try again brings them', async ({ page }) => {
  const r = await room.open(page, 'A long thread, unread', { content: lines(5) });
  await many(r, 1);
  for (let i = 1; i < 10; i++) await say(r, { comments: [{ threadId: 'critic-1', text: `Reply ${i}.` }] });
  const rest = await wholeReviews(page);
  const works = rest.fail(UNREAD);
  allowPageError(page, /status of 503/, { times: 2 });
  await again(r, page, room.app);
  await lineOf(r, 'critic-1').click();
  const thread = threadOf(r, 'critic-1');
  await thread.getByRole('button', { name: 'Show 7 more replies' }).click();
  await expect(thread.getByText('These comments didn’t load')).toBeVisible();
  await expect(r.block.getByRole('alert').filter({ hasText: 'didn’t load' })).toContainText(UNREAD);
  works();
  await r.block.getByRole('button', { name: 'Try again' }).click();
  await expect(thread.locator('.c')).toHaveCount(10);
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
});

test('7.39 in a review that isn’t all here, a comment the person resolves stays where it was, and so does one they type in as its agent resolves it', async ({
  page,
}) => {
  const r = await room.open(page, 'Pressed in part', { content: lines(40) });
  await many(r, 4);
  for (let i = 1; i < 6; i++) await say(r, { comments: [{ threadId: 'critic-1', text: `Reply ${i}.` }] });
  await r.reviseTo(`${lines(40)}\nMore.`, lines(40));
  const rest = await wholeReviews(page);
  const letGo = rest.hold();
  await again(r, page, room.app);
  await lineOf(r, 'critic-2').click();
  await threadOf(r, 'critic-2')
    .getByRole('button', { name: /^Resolve/ })
    .click();
  await expect(threadOf(r, 'critic-2')).toContainText('Resolved');
  await synced(page, room.app);
  await lineOf(r, 'critic-1').click();
  await threadOf(r, 'critic-1')
    .getByRole('button', { name: /^Reply/ })
    .click();
  const box = threadOf(r, 'critic-1').getByRole('textbox');
  await page.keyboard.type('Half a thou');
  await say(r, { resolve: ['critic-1'] });
  await synced(page, room.app);
  await page.keyboard.type('ght');
  await expect(box).toHaveValue('Half a thought');
  await r.reviseTo(`A new first line.\n${lines(40)}\nMore.`, `${lines(40)}\nMore.`);
  await synced(page, room.app);
  await expect(box).toHaveValue('Half a thought');
  letGo();
  await expect(lineOf(r, 'critic-1'), 'where its text is now, which only the server says').toContainText('on line 2');
  await expect(box).toHaveValue('Half a thought');
  await expect(box).toBeFocused();
  await expect(threadOf(r, 'critic-2'), 'finished, it’s read on its own revision since the next').toHaveCount(0);
});

test('7.29 a revision that landed while the conversation was closed: no comment is on a line it isn’t on, though the rest doesn’t load', async ({ page }) => {
  const r = await room.open(page, 'Missed a revision', { content: lines(40) });
  await many(r, 30);
  await synced(page, room.app);
  await viewRadio(r.block, 'Lines').click();
  await expect(ones(r)).toHaveCount(30);
  const rest = await wholeReviews(page);
  rest.fail(UNREAD);
  allowPageError(page, /status of 503/, { times: 3 });
  const { hash } = new URL(page.url());
  await page.goto(`${room.app.origin}/#/`);
  await synced(page, room.app);
  await r.reviseTo(`New first line.\nAnother.\n${lines(40)}`, lines(40));
  await page.goto(`${room.app.origin}/${hash}`);
  await synced(page, room.app);
  await expect(r.block).toContainText('Another.');
  await expect(waiting(r)).toHaveText('30 open');
  const now = r.itemOf().block.threads.map((/** @type {any} */ t) => [t.id, t.line]);
  for (const one of await ones(r).all()) {
    const id = await one.evaluate((el) => /** @type {HTMLElement} */ (el.closest('[data-thread]')).dataset.thread);
    await expect(one).toContainText(`on line ${new Map(now).get(id)}`);
  }
});

test('7.47 they follow the end as the rest comes in: it still follows, and their next turn of the wheel moves the view by its own amount', async ({ page }) => {
  const r = await room.open(page, 'Following as it loads', { content: lines(40) });
  await many(r, 30);
  const rest = await wholeReviews(page);
  const box = page.locator('.transcript').first();
  // The page is what scrolls in a conversation, and it says in .transcript whether it follows the end.
  const at = () => box.evaluate((el) => ({ top: scrollY, mode: /** @type {HTMLElement} */ (el).dataset.viewMode }));
  for (let turn = 0; turn < 3; turn++) {
    const letGo = rest.hold();
    await again(r, page, room.app);
    await settled(page);
    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(async () => (await at()).mode).toBe('following');
    await say(r, { comments: [{ line: 2, text: `As it loads, ${turn}.` }] });
    await synced(page, room.app);
    letGo();
    await expect(ones(r)).toHaveCount(31 + turn);
    await settled(page);
    const before = await at();
    expect(before.mode).toBe('following');
    await pointAt(page, r.block);
    await page.mouse.wheel(0, -240);
    await expect.poll(async () => (await at()).mode).toBe('reading');
    await settled(page);
    expect(Math.abs(before.top - (await at()).top - 240), `turn ${turn}`).toBeLessThan(3);
  }
});

test('the person’s own comments open no thread as the rest comes in, and another tab shows each change', async ({ page, context }) => {
  const r = await room.open(page, 'Mine among them', { content: lines(40) });
  await many(r, 30);
  const comments = [
    { threadId: 'critic-1', text: 'Mine.' },
    { line: 3, text: 'Mine too.' },
  ];
  await room.app.rt.act(r.thread.id, r.itemOf().id, 'submit', { verdict: 'comment', comments }, 1);
  const rest = await wholeReviews(page);
  const letGo = rest.hold();
  await again(r, page, room.app);
  letGo();
  await expect(ones(r)).toHaveCount(31);
  await expect(r.block.locator('.rv-one[aria-expanded="true"]')).toHaveCount(0);
  const tab = await context.newPage();
  await tab.goto(page.url());
  await synced(tab, room.app);
  await say(r, { comments: [{ line: 2, text: 'Both see this.' }] });
  for (const at of [page, tab]) {
    await synced(at, room.app);
    await expect(at.locator(`[data-block-item="${r.itemOf().id}"] .rv-waiting`)).toHaveText('32 open');
  }
  await tab.close();
});

test('7.51 a finished comment from an older revision is opened again by a reply: its line says it’s loading, then whose it is and its words', async ({
  page,
}) => {
  const r = await room.open(page, 'Back in the draft', { content: lines(40) });
  // One more open than the first page has, once it’s back, and it’s the oldest.
  await many(r, 21);
  await say(r, { resolve: ['critic-1'] });
  await r.reviseTo(`${lines(40)}\nMore.`, lines(40));
  const rest = await wholeReviews(page);
  const letGo = rest.hold();
  await again(r, page, room.app);
  await expect(ones(r)).toHaveCount(20);
  expect(rest.asked()).toBe(0);
  await say(r, { reopen: ['critic-1'], comments: [{ threadId: 'critic-1', text: 'Not yet.' }] });
  await synced(page, room.app);
  await expect(lineOf(r, 'critic-1')).toContainText('Loading comments');
  await expect(lineOf(r, 'critic-1')).not.toContainText('Code');
  await waiting(r).click();
  await expect(page.getByRole('menuitem').filter({ hasText: 'Loading comments' })).toContainText('line 1');
  await page.keyboard.press('Escape');
  letGo();
  await expect(lineOf(r, 'critic-1')).toContainText('critic');
  await expect(lineOf(r, 'critic-1')).toContainText('Point 0.');
  expect(rest.asked(), 'asked for once, unprompted').toBe(1);
});

test('7.52 Retry while an Edit box is open on a comment that’s no longer here: the review is drawn, the box has what was typed, and Try again brings the rest', async ({
  page,
}) => {
  const r = await room.open(page, 'Editing through a Retry', { content: lines(40) });
  await many(r, 1);
  await room.app.rt.act(r.thread.id, r.itemOf().id, 'submit', { verdict: 'comment', comments: [{ threadId: 'critic-1', text: 'Mine.' }] }, 1);
  const id = 'critic-1';
  await synced(page, room.app);
  await threadOf(r, id)
    .getByRole('button', { name: /^Edit your sent comment/ })
    .click();
  const box = r.block.getByRole('textbox', { name: /^Edit your sent comment/ });
  await box.fill('Mine, and why.');
  for (const text of ['One.', 'Two.', 'Three.']) await say(r, { comments: [{ threadId: id, text }] });
  await synced(page, room.app);
  const rest = await wholeReviews(page);
  const works = rest.fail(UNREAD);
  allowPageError(page, /status of 503/, { times: 1 });
  allowServerLog(/can’t write its event log \(EIO\)/);
  await room.app.store.flush();
  fail(room.app.store, Object.assign(new Error('gone'), { code: 'EIO' }));
  await reload(room.app.store);
  await synced(page, room.app);
  await expect(r.block.getByRole('alert').filter({ hasText: 'didn’t load' })).toContainText(UNREAD);
  await expect(box).toHaveValue('Mine, and why.');
  works();
  await r.block.getByRole('button', { name: 'Try again' }).click();
  await expect(r.block.locator('.rv-rest')).toHaveCount(0);
  await r.block.getByRole('button', { name: 'Send correction' }).click();
  await expect.poll(() => r.itemOf().block.threads[0].comments.at(-1)).toMatchObject({ author: 'you', text: 'Mine, and why.', edited: true });
});
