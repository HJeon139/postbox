// A revision that moves a review to a part of the conversation the page doesn’t show (#2244, #2217): a long
// conversation keeps only the messages around the view on the page, and loads only some of them. The line that says the
// review moved takes its place, the person stays there, and nothing else is drawn. And closing full screen puts the
// conversation back in order once, only if the review moved.

import { expect, test } from '@playwright/test';
import { seedBigRoom } from '../../tools/uat/big-room.mjs';
import * as arrange from '../arrange.mjs';
import { failOnPageErrors, frames, settled, synced } from './postbox.mjs';
import { drawnNow, reviseAbove, topOf } from './review-reading.mjs';
import { draftAt, roundsRoom } from './review-rounds.mjs';

/** @type {Awaited<ReturnType<typeof roundsRoom>>} */
let room;
test.beforeAll(async () => {
  room = await roundsRoom('review-moved-window');
});
test.afterAll(async () => {
  await room?.app.stop();
});
failOnPageErrors(test);

/** Another review, as long. @param {string} id */
const review = (id) => ({ id, type: 'review', version: 1, title: `${id}.md`, fallback: 'Another', format: 'markdown', content: draftAt(1) });
const keys = (/** @type {import('@playwright/test').Page} */ page) =>
  page.locator('#main > [data-key]').evaluateAll((all) => all.map((n) => /** @type {HTMLElement} */ (n).dataset.key));

for (const [what, fill] of /** @type {[string, (r: any) => unknown][]} */ ([
  // Long reviews, more of them than the page draws at once.
  [
    'not on the page',
    async (r) => {
      for (let i = 0; i < 60; i++) expect((await r.tools('author').show_block({ block: review(`more-${i}`) })).ok).toBe(true);
    },
  ],
  ['not loaded', (r) => seedBigRoom(room.app.store, r.thread.id, { count: 700 })],
]))
  test(`with the newest messages ${what}, the line that says the review moved takes its place, and nothing else is drawn`, async ({ page }) => {
    const r = await room.open(page, `The end ${what}`, {});
    await fill(r);
    await page.goto('about:blank');
    await page.goto(`${room.app.origin}/#/t/${r.thread.id}`);
    await synced(page, room.app);
    await settled(page);
    await page.locator('#main').focus();
    await page.keyboard.press('Home');
    await expect(r.block).toBeInViewport();
    await page.mouse.move(700, 450);
    await page.mouse.wheel(0, 300);
    await settled(page);
    const was = await keys(page);
    const id = r.itemOf().id;
    const at = was.indexOf(id);
    expect(was.at(-1), 'the newest message is not here').not.toBe(room.app.store.items(r.thread.id).at(-1).id);
    await reviseAbove(r);
    await drawnNow(page, room);
    const now = await keys(page);
    expect(now).toHaveLength(new Set(now).size);
    expect(now, 'the review left the page').not.toContain(id);
    expect(now[at + 1], 'the message after it is still after its line').toBe(was[at + 1]);
    const line = page.locator(`#main > [data-key="${now[at]}"]`);
    await expect(line).toHaveClass(/moved/);
    await expect(line, 'the person is at its line').toBeInViewport();
  });

test('at the end of what’s loaded, with the rest still on its way, a review that moves is drawn nowhere but at its line', async ({ page }) => {
  test.setTimeout(60_000); // up to 26 s on CI, of 30
  const r = await room.open(page, 'The rest on its way', {});
  // The review comes to the end of the first messages loaded, and more come after it.
  for (let i = 0; i < 170; i++) arrange.post(room.app.rt, r.thread.id, { kind: 'agent', text: `Note ${i}.` });
  await reviseAbove(r);
  seedBigRoom(room.app.store, r.thread.id, { count: 700 });
  await page.goto('about:blank');
  await page.goto(`${room.app.origin}/#/t/${r.thread.id}`);
  await synced(page, room.app);
  await settled(page);
  let go = () => {};
  const held = new Promise((ok) => (go = () => ok(null)));
  await page.route(/\/items\?after=/, async (route) => {
    await held;
    await route.continue();
  });
  await page.locator('#main').focus();
  await page.keyboard.press('Home');
  await expect(page.locator('#main').getByText('Note 1.', { exact: true })).toBeVisible();
  // Down to the last message that’s loaded, as a person who reads on while the next load is slow.
  await expect(async () => {
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await settled(page);
    const loaded = await page.evaluate(async (id) => (await import(String('/app/js/client.mjs'))).client.state.items[id].at(-1).id, r.thread.id);
    expect((await keys(page)).at(-1), 'the last one loaded is on the page').toBe(loaded);
  }).toPass();
  const was = await keys(page);
  expect(was, 'and so is the review').toContain(r.itemOf().id);
  await reviseAbove(r);
  await drawnNow(page, room);
  const drawn = await page.locator('#main > .item').count();
  const now = await keys(page);
  expect(now, 'the review left the page').not.toContain(r.itemOf().id);
  expect(now, 'as many messages as before, each once').toHaveLength(was.length);
  expect(drawn).toBeLessThanOrEqual(was.length);
  go();
});

test('full screen, closed after the review moved and then opened and closed again, draws the conversation again only once', async ({ page }) => {
  const r = await room.open(page, 'Closed twice', {});
  expect((await r.tools('author').show_block({ block: review('after') })).ok).toBe(true);
  await synced(page, room.app);
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await expect(page.getByRole('dialog', { name: /plan\.md/ })).toBeVisible();
  await reviseAbove(r);
  await drawnNow(page, room);
  await expect(page.getByRole('dialog', { name: /plan\.md/ }), 'drawn again, it still has its name').toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('.rv-full')).toHaveCount(0);
  await settled(page);
  const last = page.locator('#main > [data-key]').last();
  await expect(last, 'the review is the last').toHaveAttribute('data-key', r.itemOf().id);
  // What’s on the page now is there still once it’s opened and closed again.
  const first = await page.locator('#main > [data-key]').first().elementHandle();
  const top = await topOf(r.block);
  await r.block.getByRole('button', { name: 'Full screen', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('.rv-full')).toHaveCount(0);
  await settled(page);
  await frames(page);
  expect(
    await page
      .locator('#main > [data-key]')
      .first()
      .evaluate((now, then) => now === then, first),
    'the same messages',
  ).toBe(true);
  expect(Math.abs((await topOf(r.block)) - top)).toBeLessThan(2);
});
